import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { marked } from 'marked';
import { Icon } from '../coolicons';
import { sanitizeChatHtml } from '../sanitize';
import {
  type Mail,
  type CopilotChatMessage,
  type CopilotChatResponse,
  type EmailCitation,
  type AiConnectionStatus,
  type ThreadSummaryResult,
  type DraftReplyResult,
  type ExtractionResult,
  mailIdFromThread,
} from '../types';

export interface CopilotViewProps {
  selectedMail?: Mail;
  accountId?: string;
  onSelectMail?: (mailId: number, mailObj?: Mail) => void;
  onOpenComposer?: (opts: { to?: string; cc?: string; subject?: string; body?: string }) => void;
  onSmartSearch?: (query: string) => void;
}

marked.setOptions({
  gfm: true,
  breaks: true,
});

function renderMarkdownToHtml(markdown: string): string {
  try {
    return sanitizeChatHtml(marked.parse(markdown) as string);
  } catch {
    return escapeHtml(markdown);
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character);
}

function MarkdownMessage({ content, isUser }: { content: string; isUser: boolean }) {
  if (isUser) {
    return <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{content}</div>;
  }
  const html = renderMarkdownToHtml(content);
  return (
    <div
      className="copilot-markdown-content"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export function CopilotView({
  selectedMail,
  accountId,
  onSelectMail,
  onOpenComposer,
  onSmartSearch,
}: CopilotViewProps) {
  const [messages, setMessages] = useState<CopilotChatMessage[]>(() => {
    try {
      const saved = localStorage.getItem('auramail-copilot-history');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [];
  });

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [citationsByMsgIndex, setCitationsByMsgIndex] = useState<Record<number, EmailCitation[]>>({});
  const [status, setStatus] = useState<AiConnectionStatus | null>(null);
  const [statusChecking, setStatusChecking] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Check AI connection status
  const checkStatus = async () => {
    setStatusChecking(true);
    try {
      const res = await invoke<AiConnectionStatus>('ai_test_connection', { settings: null });
      setStatus(res);
    } catch (e) {
      setStatus({
        ok: false,
        provider: 'ollama',
        endpointUrl: 'http://localhost:11434',
        modelName: '',
        latencyMs: 0,
        message: 'Non connecté',
        availableModels: [],
      });
    } finally {
      setStatusChecking(false);
    }
  };

  useEffect(() => {
    checkStatus();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('auramail-copilot-history', JSON.stringify(messages));
    } catch {}
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = async (textToSend?: string) => {
    const prompt = (textToSend ?? input).trim();
    if (!prompt || loading) return;

    const userMsg: CopilotChatMessage = { role: 'user', content: prompt };
    const updatedMessages = [...messages, userMsg];
    setMessages(updatedMessages);
    setInput('');
    setLoading(true);

    try {
      const response = await invoke<CopilotChatResponse>('ai_copilot_chat', {
        messages: updatedMessages,
        accountId: accountId || null,
      });

      const assistantMsg: CopilotChatMessage = {
        role: 'assistant',
        content: response.reply,
      };

      const newIndex = updatedMessages.length;
      if (response.citations && response.citations.length > 0) {
        setCitationsByMsgIndex(prev => ({
          ...prev,
          [newIndex]: response.citations,
        }));
      }

      setMessages([...updatedMessages, assistantMsg]);
    } catch (err) {
      const errorMsg: CopilotChatMessage = {
        role: 'assistant',
        content: `Désolé, une erreur est survenue lors de la communication avec l'assistant : ${err instanceof Error ? err.message : String(err)}`,
      };
      setMessages([...updatedMessages, errorMsg]);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickSummarize = async () => {
    if (!selectedMail) return;
    setLoading(true);
    try {
      const res = await invoke<ThreadSummaryResult>('ai_summarize_thread', {
        subject: selectedMail.subject,
        sender: selectedMail.sender,
        content: selectedMail.body || selectedMail.preview,
      });

      const keyPointsFormatted = res.keyPoints.map(p => `• ${p}`).join('\n');
      const actionFormatted = res.nextAction ? `\n\n**Action recommandée :** ${res.nextAction}` : '';
      const replyContent = `**Résumé de l'email :** « ${selectedMail.subject} »\n\n${res.summary}\n\n**Points clés :**\n${keyPointsFormatted}${actionFormatted}\n\n_Sentiment : ${res.sentiment}_`;

      setMessages(prev => [
        ...prev,
        { role: 'user', content: `Résumer l'email : ${selectedMail.subject}` },
        { role: 'assistant', content: replyContent },
      ]);
    } catch (e) {
      handleSend(`Résume l'email : ${selectedMail.subject}`);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickDraft = async (intent: string) => {
    if (!selectedMail) return;
    setLoading(true);
    try {
      const res = await invoke<DraftReplyResult>('ai_draft_reply', {
        subject: selectedMail.subject,
        sender: selectedMail.sender,
        content: selectedMail.body || selectedMail.preview,
        intent,
        customInstructions: null,
        userName: null,
      });

      const intentLabel = intent === 'agree' ? 'Accord / Confirmation' : intent === 'decline' ? 'Refus poli' : 'Demande d\'informations';
      const replyContent = `**Proposition de réponse (${intentLabel}) :**\n\nSujet : \`${res.subject}\`\n\n\`\`\`text\n${res.body}\n\`\`\``;

      setMessages(prev => [
        ...prev,
        { role: 'user', content: `Rédige une réponse (${intentLabel}) pour : ${selectedMail.subject}` },
        { role: 'assistant', content: replyContent },
      ]);

      if (onOpenComposer) {
        onOpenComposer({
          to: selectedMail.email,
          subject: res.subject,
          body: res.body,
        });
      }
    } catch (e) {
      handleSend(`Rédige une réponse pour : ${selectedMail.subject}`);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickExtract = async () => {
    if (!selectedMail) return;
    setLoading(true);
    try {
      const res = await invoke<ExtractionResult>('ai_extract_action_items', {
        subject: selectedMail.subject,
        content: selectedMail.body || selectedMail.preview,
      });

      let content = `**Analyse des tâches & échéances pour :** « ${selectedMail.subject} »\n\n`;

      if (res.tasks.length > 0) {
        content += `**Tâches identifiées :**\n${res.tasks.map(t => `• [${t.priority.toUpperCase()}] ${t.task}`).join('\n')}\n\n`;
      } else {
        content += `_Aucune tâche explicite identifiée._\n\n`;
      }

      if (res.deadlines.length > 0) {
        content += `**Échéances :**\n${res.deadlines.map(d => `• ${d.title} (Délai : ${d.dateStr})`).join('\n')}\n\n`;
      }

      if (res.keyFigures.length > 0) {
        content += `**Montants & Références :**\n${res.keyFigures.map(f => `• ${f}`).join('\n')}\n\n`;
      }

      setMessages(prev => [
        ...prev,
        { role: 'user', content: `Extraire les tâches de : ${selectedMail.subject}` },
        { role: 'assistant', content },
      ]);
    } catch (e) {
      handleSend(`Extrais les tâches de : ${selectedMail.subject}`);
    } finally {
      setLoading(false);
    }
  };

  const clearHistory = () => {
    setMessages([]);
    setCitationsByMsgIndex({});
    try {
      localStorage.removeItem('auramail-copilot-history');
    } catch {}
  };

  return (
    <section className="content-page copilot-page" style={{ height: '100%', display: 'flex', flexDirection: 'column', padding: '16px 24px', boxSizing: 'border-box' }}>
      {/* Copilot Header */}
      <div className="copilot-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div>
          <div className="eyebrow" style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', color: 'var(--accent, #9c5149)' }}>
            ASSISTANT COUTEAU SUISSE
          </div>
          <h1 style={{ fontSize: 22, margin: '2px 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            Aura Copilot <Icon name="sun" size={20} />
          </h1>
          <p className="page-subtitle" style={{ fontSize: 13, margin: 0, opacity: 0.75 }}>
            Trier, trouver, résumer, rédiger. Vos courriels restent 100% privés.
          </p>
        </div>

        {/* AI Status Badge */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            className={`local-status ${status?.ok ? 'ai-online' : 'ai-offline'}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 12px',
              borderRadius: 20,
              background: status?.ok ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
              border: `1px solid ${status?.ok ? '#10b981' : '#ef4444'}`,
              fontSize: 12,
            }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: status?.ok ? '#10b981' : '#ef4444',
                boxShadow: status?.ok ? '0 0 8px #10b981' : 'none',
              }}
            />
            <span>
              <b>{status?.ok ? (status.provider === 'ollama' ? `Ollama (${status.modelName || 'Local'})` : 'AuraMate IA') : 'Mode Hors-ligne (Règles locales)'}</b>
              {status?.ok && status.latencyMs > 0 && (
                <small style={{ marginLeft: 6, opacity: 0.7, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                  <Icon name="zap" size={11} /> {status.latencyMs}ms
                </small>
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={checkStatus}
            disabled={statusChecking}
            title="Tester la connexion IA"
            style={{
              background: 'transparent',
              border: '1px solid var(--theme-border, #ddd)',
              borderRadius: 8,
              padding: '6px 8px',
              cursor: 'pointer',
              color: 'var(--theme-text, #222)',
            }}
          >
            <Icon name="arrow-reload-02" size={14} />
          </button>
        </div>
      </div>

      {/* Active Context Banner */}
      {selectedMail && (
        <div
          style={{
            background: 'var(--accent-soft, rgba(156, 81, 73, 0.08))',
            border: '1px solid var(--accent, #9c5149)',
            borderRadius: 10,
            padding: '8px 12px',
            marginBottom: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
            <span style={{ fontWeight: 600, color: 'var(--accent, #9c5149)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Icon name="pin" size={13} /> Contexte actif :
            </span>
            <span style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
              <b>{selectedMail.subject}</b> — {selectedMail.sender}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              onClick={handleQuickSummarize}
              disabled={loading}
              style={{ padding: '4px 10px', fontSize: 11, borderRadius: 6, background: 'var(--theme-surface, #fff)', border: '1px solid var(--theme-border, #ccc)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <Icon name="note-edit" size={12} /> Résumer
            </button>
            <button
              type="button"
              onClick={() => handleQuickDraft('agree')}
              disabled={loading}
              style={{ padding: '4px 10px', fontSize: 11, borderRadius: 6, background: 'var(--theme-surface, #fff)', border: '1px solid var(--theme-border, #ccc)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <Icon name="zap" size={12} /> Répondre
            </button>
            <button
              type="button"
              onClick={handleQuickExtract}
              disabled={loading}
              style={{ padding: '4px 10px', fontSize: 11, borderRadius: 6, background: 'var(--theme-surface, #fff)', border: '1px solid var(--theme-border, #ccc)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <Icon name="check-circle" size={12} /> Tâches
            </button>
          </div>
        </div>
      )}

      {/* Main Chat Messages Pane */}
      <div
        className="chat-pane"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--theme-surface, #ffffff)',
          borderRadius: 12,
          border: '1px solid var(--theme-border, #e5e7eb)',
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        <div
          className="chat-messages"
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {messages.length === 0 ? (
            <div style={{ margin: 'auto', textAlign: 'center', maxWidth: 480, padding: 20 }}>
              <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'var(--accent-soft, rgba(156,81,73,0.12))', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px', color: 'var(--accent, #9c5149)' }}>
                <Icon name="sun" size={24} />
              </div>
              <h2 style={{ fontSize: 18, marginBottom: 8 }}>Votre couteau suisse IA est prêt</h2>
              <p style={{ fontSize: 13, opacity: 0.75, marginBottom: 20 }}>
                Posez vos questions, trouvez des courriels par sujet ou date, générez des synthèses ou préparez vos réponses en 1 clic.
              </p>

              {/* Prompt Suggestion Chips */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, textAlign: 'left' }}>
                {[
                  { icon: 'search', label: "Factures d'octobre", prompt: "Trouve toutes les factures reçues au mois d'octobre" },
                  { icon: 'zap', label: "Mails urgents non lus", prompt: "Quels sont mes messages urgents ou prioritaires non lus ?" },
                  { icon: 'check-circle', label: "Extraire les tâches", prompt: "Extrais la liste des actions à mener et des échéances de cette semaine" },
                  { icon: 'note-edit', label: "Résumer mes échanges", prompt: "Fais-moi un résumé synthétique de mes derniers messages reçus" },
                ].map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSend(item.prompt)}
                    style={{
                      padding: '10px 12px',
                      background: 'var(--theme-raised, #f8f9fa)',
                      border: '1px solid var(--theme-border, #e2e8f0)',
                      borderRadius: 8,
                      fontSize: 12,
                      cursor: 'pointer',
                      textAlign: 'left',
                      color: 'var(--theme-text, #333)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <Icon name={item.icon} size={14} style={{ color: 'var(--accent, #7161df)', flexShrink: 0 }} />
                    <b>{item.label}</b>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, index) => (
              <div
                key={index}
                style={{
                  alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                  maxWidth: '82%',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: msg.role === 'user' ? '14px 14px 2px 14px' : '14px 14px 14px 2px',
                    background: msg.role === 'user' ? 'var(--accent, #9c5149)' : 'var(--theme-raised, #f1f5f9)',
                    color: msg.role === 'user' ? '#ffffff' : 'var(--theme-text, #1e293b)',
                    fontSize: 13,
                    lineHeight: 1.55,
                    wordBreak: 'break-word',
                  }}
                >
                  <MarkdownMessage content={msg.content} isUser={msg.role === 'user'} />
                </div>

                {/* Citations cards */}
                {citationsByMsgIndex[index] && citationsByMsgIndex[index].length > 0 && (
                  <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <small style={{ fontSize: 11, fontWeight: 600, opacity: 0.65 }}>Emails cités :</small>
                    {citationsByMsgIndex[index].map((cit, citIdx) => (
                      <div
                        key={citIdx}
                        style={{
                          background: 'var(--theme-surface, #fff)',
                          border: '1px solid var(--theme-border, #e2e8f0)',
                          borderRadius: 8,
                          padding: '6px 10px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          fontSize: 11,
                        }}
                      >
                        <div style={{ overflow: 'hidden' }}>
                          <b style={{ display: 'block', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                            {cit.subject}
                          </b>
                          <small style={{ opacity: 0.7 }}>{cit.sender} · {cit.date}</small>
                        </div>
                        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                          {onSmartSearch && (
                            <button
                              type="button"
                              onClick={() => onSmartSearch(cit.subject)}
                              title="Filtrer la boîte avec ce sujet"
                              style={{
                                padding: '3px 7px',
                                borderRadius: 6,
                                background: 'var(--theme-raised, #f1f5f9)',
                                color: 'var(--theme-text, #333)',
                                border: '1px solid var(--theme-border, #ccc)',
                                fontSize: 10,
                                cursor: 'pointer',
                              }}
                            >
                              Filtrer
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (onSelectMail && cit.emailId) {
                                const mailId = mailIdFromThread(cit.threadId || cit.emailId);
                                const mailObj: Mail = {
                                  id: mailId,
                                  threadId: cit.threadId || cit.emailId,
                                  messageId: cit.emailId,
                                  sender: cit.sender,
                                  email: cit.sender,
                                  subject: cit.subject,
                                  preview: cit.snippet,
                                  body: cit.snippet,
                                  category: 'Personnel',
                                  time: cit.date ? new Date(cit.date).toLocaleString('fr-FR') : '',
                                  initials: cit.sender.slice(0, 2).toUpperCase(),
                                  color: '#d9d2ed',
                                  unread: false,
                                  starred: false,
                                  status: 'inbox',
                                  attachments: [],
                                  conversation: [],
                                };
                                onSelectMail(mailId, mailObj);
                              }
                            }}
                            style={{
                              padding: '3px 8px',
                              borderRadius: 6,
                              background: 'var(--accent, #9c5149)',
                              color: '#fff',
                              border: 'none',
                              fontSize: 10,
                              cursor: 'pointer',
                            }}
                          >
                            Ouvrir
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}

          {loading && (
            <div style={{ alignSelf: 'flex-start', padding: '10px 14px', background: 'var(--theme-raised, #f1f5f9)', borderRadius: '14px 14px 14px 2px', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="spinner" style={{ width: 12, height: 12, border: '2px solid #ccc', borderTopColor: 'var(--accent, #9c5149)', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.8s linear infinite' }} />
              <span>Aura Copilot réfléchit…</span>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        <div
          style={{
            padding: '10px 14px',
            borderTop: '1px solid var(--theme-border, #e5e7eb)',
            background: 'var(--theme-surface, #ffffff)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', gap: 8 }}>
            <textarea
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="Posez une question, demandez un résumé ou une recherche…"
              rows={2}
              style={{
                flex: 1,
                resize: 'none',
                padding: '8px 12px',
                borderRadius: 8,
                border: '1px solid var(--theme-border, #cbd5e1)',
                fontSize: 13,
                fontFamily: 'inherit',
                background: 'var(--theme-background, #fff)',
                color: 'var(--theme-text, #111)',
                outline: 'none',
              }}
            />
            <button
              type="button"
              onClick={() => handleSend()}
              disabled={loading || !input.trim()}
              style={{
                background: 'var(--accent, #9c5149)',
                color: '#ffffff',
                border: 'none',
                borderRadius: 8,
                padding: '0 16px',
                cursor: loading || !input.trim() ? 'not-allowed' : 'pointer',
                opacity: loading || !input.trim() ? 0.6 : 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="arrow-up-lg" size={16} />
            </button>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, opacity: 0.65 }}>
            <span>Appuyez sur Entrée pour envoyer · Maj+Entrée pour nouvelle ligne</span>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={clearHistory}
                style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', textDecoration: 'underline' }}
              >
                Effacer la conversation
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
