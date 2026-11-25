import React, { useState, useEffect, useRef, useCallback } from 'react';
import { marked } from 'marked';
import { Icon } from '../coolicons';
import type { OutgoingAttachment, ContactSuggestion } from '../types';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export interface ComposerModalProps {
  show: boolean;
  onClose: () => void;
  onSend: (
    to: string,
    subject: string,
    body: string,
    cc?: string,
    bcc?: string,
    attachments?: OutgoingAttachment[],
    bodyHtml?: string,
    scheduledAt?: string | null
  ) => Promise<void>;
  onSaveDraft: (
    to: string,
    subject: string,
    body: string,
    cc?: string,
    bcc?: string,
    bodyHtml?: string,
    attachments?: string,
    draftId?: string
  ) => Promise<string | null>;
  initialDraftId?: string;
  initialTo?: string;
  initialSubject?: string;
  initialBody?: string;
  initialCc?: string;
  initialBcc?: string;
  initialBodyHtml?: string;
  initialAttachments?: OutgoingAttachment[];
  saving: boolean;
  error: string;
  accountSignature?: string;
  selectedMailboxId?: string;
}

export function ComposerModal({
  show,
  onClose,
  onSend,
  onSaveDraft,
  initialDraftId,
  initialTo = '',
  initialSubject = '',
  initialBody = '',
  initialCc = '',
  initialBcc = '',
  initialBodyHtml = '',
  initialAttachments = [],
  saving,
  error,
  accountSignature,
  selectedMailboxId,
}: ComposerModalProps) {
  const [knownContacts, setKnownContacts] = useState<ContactSuggestion[]>([]);
  const [activeSuggestionField, setActiveSuggestionField] = useState<'to' | 'cc' | 'bcc' | null>(null);
  const [draftId, setDraftId] = useState<string | null>(initialDraftId ?? null);
  const [lastSaveTime, setLastSaveTime] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedSnapshotRef = useRef<string>('');

  useEffect(() => {
    if (show) {
      void invoke<ContactSuggestion[]>('get_known_contacts', { accountId: selectedMailboxId || null })
        .then(c => {
          if (Array.isArray(c)) setKnownContacts(c);
        })
        .catch(() => {});
    }
  }, [show, selectedMailboxId]);

  // Native Tauri OS file drag & drop listener
  useEffect(() => {
    if (!show) return;

    let unlisten: (() => void) | undefined;
    let isCancelled = false;

    try {
      getCurrentWindow()
        .onDragDropEvent(async event => {
          if (isCancelled) return;
          const payload = event.payload;
          if (payload.type === 'enter' || payload.type === 'over') {
            setIsDraggingOver(true);
          } else if (payload.type === 'leave') {
            setIsDraggingOver(false);
          } else if (payload.type === 'drop') {
            setIsDraggingOver(false);
            if (payload.paths && payload.paths.length > 0) {
              for (const filePath of payload.paths) {
                try {
                  const att = await invoke<OutgoingAttachment>('read_attachment_from_path', {
                    path: filePath,
                  });
                  if (att) {
                    setAttachments(prev => [...prev, att]);
                  }
                } catch (err) {
                  console.error('Failed to read dropped file:', filePath, err);
                }
              }
            }
          }
        })
        .then(fn => {
          if (isCancelled) {
            fn();
          } else {
            unlisten = fn;
          }
        })
        .catch(err => {
          console.warn('onDragDropEvent failed or not supported in this environment:', err);
        });
    } catch (e) {
      console.warn('getCurrentWindow failed:', e);
    }

    return () => {
      isCancelled = true;
      if (unlisten) unlisten();
    };
  }, [show]);

  const [to, setTo] = useState(initialTo);
  const [showCcBcc, setShowCcBcc] = useState(Boolean(initialCc || initialBcc));
  const [cc, setCc] = useState(initialCc);
  const [bcc, setBcc] = useState(initialBcc);
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);
  const [bodyHtml, setBodyHtml] = useState(initialBodyHtml);
  const [isHtmlMode, setIsHtmlMode] = useState(true);
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>(initialAttachments);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isScheduled, setIsScheduled] = useState(false);
  const [scheduledTime, setScheduledTime] = useState('');
  const [aiRefining, setAiRefining] = useState(false);
  const [activeAiStyleLabel, setActiveAiStyleLabel] = useState<string>('');
  const [showAiMenu, setShowAiMenu] = useState(false);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const processFiles = (files: FileList | File[]) => {
    Array.from(files).forEach(file => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        const base64Data = result.split(',')[1] || '';
        setAttachments(prev => [
          ...prev,
          {
            filename: file.name,
            mime_type: file.type || 'application/octet-stream',
            data_base64: base64Data,
            size: file.size,
          },
        ]);

        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
        }
        saveTimeoutRef.current = setTimeout(() => {
          void saveDraft();
        }, 3000);
      };
      reader.readAsDataURL(file);
    });
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      processFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      processFiles(e.dataTransfer.files);
    }
  };

  const removeAttachment = (index: number) => {
    setAttachments(prev => prev.filter((_, i) => i !== index));
  };

  const applyFormat = (tag: string) => {
    if (!textareaRef.current) return;
    const el = textareaRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = el.value.substring(start, end);
    const formatted = `<${tag}>${selected}</${tag}>`;
    el.value = el.value.substring(0, start) + formatted + el.value.substring(end);
    el.selectionStart = start;
    el.selectionEnd = start + formatted.length;
    el.focus();
    setBody(el.value);
  };

  const handleOpenLinkModal = () => {
    if (!textareaRef.current) return;
    const el = textareaRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = el.value.substring(start, end);
    setLinkText(selected || '');
    setLinkUrl('');
    setShowLinkModal(true);
  };

  const handleApplyLink = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!textareaRef.current || !linkUrl.trim()) {
      setShowLinkModal(false);
      return;
    }
    const el = textareaRef.current;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const display = linkText.trim() || linkUrl.trim();
    const formatted = isHtmlMode
      ? `<a href="${linkUrl.trim()}" target="_blank" rel="noopener noreferrer">${display}</a>`
      : `[${display}](${linkUrl.trim()})`;

    el.value = el.value.substring(0, start) + formatted + el.value.substring(end);
    el.selectionStart = start + formatted.length;
    el.selectionEnd = start + formatted.length;
    el.focus();
    setBody(el.value);
    setShowLinkModal(false);
    setLinkUrl('');
    setLinkText('');

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }
    saveTimeoutRef.current = setTimeout(() => {
      void saveDraft();
    }, 3000);
  };

  function bodyToHtml(text: string): string {
    try {
      return marked.parse(text, { async: false, breaks: true, gfm: true }) as string;
    } catch {
      const escaped = text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br/>');
      return `<p>${escaped}</p>`;
    }
  }

  const saveDraft = useCallback(async () => {
    const hasContent = Boolean(
      to.trim() || cc.trim() || bcc.trim() || subject.trim() || body.trim() || attachments.length > 0
    );
    if (!hasContent) return null;
    setIsSaving(true);
    try {
      const bodyHtmlValue = isHtmlMode ? (bodyHtml || bodyToHtml(body)) : undefined;
      const attachmentsJson = attachments.length > 0 ? JSON.stringify(attachments) : undefined;
      const id = await onSaveDraft(
        to,
        subject,
        body,
        cc.trim() ? cc.trim() : undefined,
        bcc.trim() ? bcc.trim() : undefined,
        bodyHtmlValue,
        attachmentsJson,
        draftId || undefined
      );
      if (id) {
        setDraftId(id);
      }
      setLastSaveTime(Date.now());
      lastSavedSnapshotRef.current = JSON.stringify({
        to,
        cc,
        bcc,
        subject,
        body,
        attCount: attachments.length,
      });
      return id;
    } catch (err) {
      console.error('Failed to save draft:', err);
      return null;
    } finally {
      setIsSaving(false);
    }
  }, [to, subject, body, cc, bcc, bodyHtml, isHtmlMode, attachments, draftId, onSaveDraft]);

  useEffect(() => {
    const hasContent = Boolean(
      to.trim() || cc.trim() || bcc.trim() || subject.trim() || body.trim() || attachments.length > 0
    );
    if (!show || !hasContent) return;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }
    saveTimeoutRef.current = setTimeout(() => {
      void saveDraft();
    }, 3000);
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [show, to, subject, body, cc, bcc, attachments, saveDraft]);

  useEffect(() => {
    setDraftId(initialDraftId ?? null);
    setTo(initialTo);
    setSubject(initialSubject);
    let finalBody = initialBody;
    if (accountSignature && accountSignature.trim() && !finalBody.includes(accountSignature.trim())) {
      finalBody = finalBody ? `${finalBody}\n\n-- \n${accountSignature}` : `\n\n-- \n${accountSignature}`;
    }
    setBody(finalBody);
    setCc(initialCc);
    setBcc(initialBcc);
    setShowCcBcc(Boolean(initialCc || initialBcc));
    setAttachments(initialAttachments || []);
    if (initialBodyHtml) {
      setBodyHtml(initialBodyHtml);
    }
    lastSavedSnapshotRef.current = JSON.stringify({
      to: initialTo,
      cc: initialCc,
      bcc: initialBcc,
      subject: initialSubject,
      body: finalBody,
      attCount: (initialAttachments || []).length,
    });
  }, [initialDraftId, initialTo, initialSubject, initialBody, initialCc, initialBcc, initialAttachments, initialBodyHtml, show, accountSignature]);

  const getLastToken = (val: string) => {
    const parts = val.split(',');
    return parts[parts.length - 1].trim().toLowerCase();
  };

  const getFilteredSuggestions = (fieldVal: string) => {
    const token = getLastToken(fieldVal);
    if (!token) return [];
    return knownContacts
      .filter(c => c.address.toLowerCase().includes(token) || c.name.toLowerCase().includes(token))
      .slice(0, 5);
  };

  const insertSuggestion = (field: 'to' | 'cc' | 'bcc', c: ContactSuggestion) => {
    const display = c.name && c.name !== c.address ? `${c.name} <${c.address}>` : c.address;
    const cur = field === 'to' ? to : field === 'cc' ? cc : bcc;
    const setter = field === 'to' ? setTo : field === 'cc' ? setCc : setBcc;
    const parts = cur.split(',');
    parts[parts.length - 1] = ' ' + display;
    setter(parts.map(p => p.trim()).filter(Boolean).join(', ') + ', ');
    setActiveSuggestionField(null);
  };

  const handleAiPolish = async (style: 'formal' | 'warm' | 'concise') => {
    if (!body.trim()) return;
    const label =
      style === 'formal'
        ? 'Plus formel & courtois'
        : style === 'warm'
        ? 'Plus chaleureux & amical'
        : 'Plus concis & direct';

    setAiRefining(true);
    setActiveAiStyleLabel(label);
    setShowAiMenu(false);
    try {
      const res = await invoke<{ body: string; subject?: string }>('ai_draft_reply', {
        sender: to || 'Destinataire',
        subject: subject || 'Message',
        content: body,
        intent: style,
        customInstructions: null,
        userName: null,
      });

      if (res && res.body) {
        setBody(res.body);
      }
    } catch (err) {
      console.warn('AI polish error:', err);
    } finally {
      setAiRefining(false);
      setActiveAiStyleLabel('');
    }
  };

  const handleClose = async () => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    const currentSnapshot = JSON.stringify({
      to,
      cc,
      bcc,
      subject,
      body,
      attCount: attachments.length,
    });
    const isModified = currentSnapshot !== lastSavedSnapshotRef.current;
    const hasContent = Boolean(
      to.trim() || cc.trim() || bcc.trim() || subject.trim() || body.trim() || attachments.length > 0
    );
    if (isModified && hasContent && !isSaving) {
      try {
        await saveDraft();
      } catch (err) {
        console.warn('Failed to flush unsaved draft on close:', err);
      }
    }
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      void handleClose();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (to.trim() && !saving) {
        handleSubmit(e);
      }
    }
  };

  if (!show) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!to.trim()) return;
    const bodyHtmlValue = isHtmlMode ? bodyToHtml(body) : undefined;
    void onSend(
      to,
      subject,
      body,
      cc.trim() ? cc.trim() : undefined,
      bcc.trim() ? bcc.trim() : undefined,
      attachments.length > 0 ? attachments : undefined,
      bodyHtmlValue,
      isScheduled && scheduledTime ? scheduledTime : undefined
    );

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }
  };

  const isReply = subject.toLowerCase().startsWith('re:');

  return (
    <div
      className="modal-backdrop composer-backdrop"
      onClick={e => {
        if (e.target === e.currentTarget) void handleClose();
      }}
    >
      <form
        className="compose-modal composer-card"
        onSubmit={handleSubmit}
        onDragOver={handleDragOver}
        onDragEnter={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onKeyDown={handleKeyDown}
      >
        {isDraggingOver && (
          <div className="composer-drop-overlay">
            <Icon name="upload" size={36} />
            <b>Déposez vos fichiers pour les joindre</b>
            <span>Relâchez pour ajouter à ce message</span>
          </div>
        )}

        {/* Modal Header */}
        <div className="composer-header">
          <div className="composer-title">
            <div className="composer-title-icon">
              <Icon name={isReply ? 'arrow-undo-down-left' : 'note-edit'} size={15} />
            </div>
            <span>{isReply ? 'Répondre au message' : 'Nouveau message'}</span>
          </div>
          <button
            type="button"
            className="composer-close-btn"
            onClick={() => void handleClose()}
            aria-label="Fermer"
            title="Fermer (Échap)"
          >
            <Icon name="close" size={15} />
          </button>
        </div>

        {/* Animated AI Progress Bar */}
        {aiRefining && (
          <div className="composer-ai-progress-track">
            <div className="composer-ai-progress-bar" />
          </div>
        )}

        {/* Recipient Fields */}
        <div className="composer-fields">
          {/* TO Field */}
          <div className="composer-field-row">
            <span className="composer-field-badge">À</span>
            <div className="composer-input-wrap">
              <input
                value={to}
                onChange={e => {
                  setTo(e.target.value);
                  setActiveSuggestionField('to');
                }}
                onFocus={() => setActiveSuggestionField('to')}
                placeholder="Destinataire(s) séparés par virgule…"
                type="text"
                required
                className="composer-input"
                autoFocus
              />
              {activeSuggestionField === 'to' && getFilteredSuggestions(to).length > 0 && (
                <div className="composer-suggestions-menu">
                  {getFilteredSuggestions(to).map((c, i) => (
                    <div
                      key={i}
                      onMouseDown={e => {
                        e.preventDefault();
                        insertSuggestion('to', c);
                      }}
                      className="composer-suggestion-item"
                    >
                      <span className="composer-suggestion-avatar">
                        {(c.name || c.address).charAt(0).toUpperCase()}
                      </span>
                      <div className="composer-suggestion-info">
                        <b>{c.name || c.address}</b>
                        <small>{c.address}</small>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              className={`composer-toggle-cc-btn ${showCcBcc ? 'active' : ''}`}
              onClick={() => setShowCcBcc(v => !v)}
              title={showCcBcc ? 'Masquer Cc / Cci' : 'Ajouter Cc / Cci'}
            >
              {showCcBcc ? 'Masquer Cc' : '+ Cc / Cci'}
            </button>
          </div>

          {/* CC / BCC Fields */}
          {showCcBcc && (
            <>
              <div className="composer-field-row composer-subrow">
                <span className="composer-field-badge">Cc</span>
                <div className="composer-input-wrap">
                  <input
                    value={cc}
                    onChange={e => {
                      setCc(e.target.value);
                      setActiveSuggestionField('cc');
                    }}
                    onFocus={() => setActiveSuggestionField('cc')}
                    placeholder="Copie conforme…"
                    type="text"
                    className="composer-input"
                  />
                  {activeSuggestionField === 'cc' && getFilteredSuggestions(cc).length > 0 && (
                    <div className="composer-suggestions-menu">
                      {getFilteredSuggestions(cc).map((c, i) => (
                        <div
                          key={i}
                          onMouseDown={e => {
                            e.preventDefault();
                            insertSuggestion('cc', c);
                          }}
                          className="composer-suggestion-item"
                        >
                          <span className="composer-suggestion-avatar">
                            {(c.name || c.address).charAt(0).toUpperCase()}
                          </span>
                          <div className="composer-suggestion-info">
                            <b>{c.name || c.address}</b>
                            <small>{c.address}</small>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="composer-field-row composer-subrow">
                <span className="composer-field-badge">Cci</span>
                <div className="composer-input-wrap">
                  <input
                    value={bcc}
                    onChange={e => {
                      setBcc(e.target.value);
                      setActiveSuggestionField('bcc');
                    }}
                    onFocus={() => setActiveSuggestionField('bcc')}
                    placeholder="Copie cachée invisible…"
                    type="text"
                    className="composer-input"
                  />
                  {activeSuggestionField === 'bcc' && getFilteredSuggestions(bcc).length > 0 && (
                    <div className="composer-suggestions-menu">
                      {getFilteredSuggestions(bcc).map((c, i) => (
                        <div
                          key={i}
                          onMouseDown={e => {
                            e.preventDefault();
                            insertSuggestion('bcc', c);
                          }}
                          className="composer-suggestion-item"
                        >
                          <span className="composer-suggestion-avatar">
                            {(c.name || c.address).charAt(0).toUpperCase()}
                          </span>
                          <div className="composer-suggestion-info">
                            <b>{c.name || c.address}</b>
                            <small>{c.address}</small>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {/* Subject Field */}
          <div className="composer-field-row">
            <span className="composer-field-badge">Objet</span>
            <div className="composer-input-wrap">
              <input
                value={subject}
                onChange={e => setSubject(e.target.value)}
                placeholder="Sujet de votre message…"
                required
                className="composer-input"
              />
            </div>
          </div>
        </div>

        {/* Formatting & AI Toolbar */}
        <div className="composer-toolbar">
          <div className="composer-format-group">
            <button
              type="button"
              className="composer-tool-btn"
              onClick={() => applyFormat('b')}
              title="Gras (sélectionnez du texte)"
            >
              <b>B</b>
            </button>
            <button
              type="button"
              className="composer-tool-btn"
              onClick={() => applyFormat('i')}
              title="Italique"
            >
              <i>I</i>
            </button>
            <button
              type="button"
              className="composer-tool-btn"
              onClick={() => applyFormat('u')}
              title="Souligné"
            >
              <u>U</u>
            </button>
            <button
              type="button"
              className={`composer-tool-btn ${showLinkModal ? 'active' : ''}`}
              onClick={handleOpenLinkModal}
              title="Lier un document ou insérer un lien web"
            >
              <Icon name="link" size={13} />
            </button>
            <label
              className="composer-tool-btn"
              title="Joindre un fichier ou document"
              style={{ cursor: 'pointer', position: 'relative' }}
            >
              <Icon name="paperclip" size={13} />
              <input
                type="file"
                multiple
                onChange={handleFileSelect}
                style={{
                  position: 'absolute',
                  inset: 0,
                  opacity: 0,
                  width: '100%',
                  height: '100%',
                  cursor: 'pointer',
                }}
              />
            </label>
          </div>

          <div className="composer-toolbar-divider" />

          {/* AI Writing Assistant */}
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className={`composer-ai-refine-btn ${aiRefining ? 'loading' : ''}`}
              onClick={() => setShowAiMenu(v => !v)}
              disabled={aiRefining || !body.trim()}
              title="Améliorer le style ou le ton avec l'IA"
            >
              <span className={aiRefining ? 'composer-ai-spin' : ''}>
                <Icon name="edit" size={13} />
              </span>
              <span>{aiRefining ? 'Amélioration IA…' : 'Style IA ▾'}</span>
            </button>
            {showAiMenu && (
              <div className="composer-ai-dropdown">
                <button
                  type="button"
                  onClick={() => handleAiPolish('formal')}
                  className="composer-ai-dropdown-item"
                >
                  <Icon name="check-circle" size={13} />
                  <span>Plus formel & courtois</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAiPolish('warm')}
                  className="composer-ai-dropdown-item"
                >
                  <Icon name="leaf" size={13} />
                  <span>Plus chaleureux & amical</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAiPolish('concise')}
                  className="composer-ai-dropdown-item"
                >
                  <Icon name="zap" size={13} />
                  <span>Plus concis & direct</span>
                </button>
              </div>
            )}
          </div>

          <div className="composer-toolbar-right">
            <button
              type="button"
              className={`composer-html-toggle ${isHtmlMode ? 'active' : ''}`}
              onClick={() => setIsHtmlMode(v => !v)}
              title="Bascule entre le rendu HTML enrichi et texte brut"
            >
              {isHtmlMode ? 'Mode HTML actif' : 'Texte brut'}
            </button>
          </div>
        </div>

        {/* AI Status Banner */}
        {aiRefining && (
          <div className="composer-ai-status-banner">
            <span className="composer-ai-status-pulse" />
            <Icon name="edit" size={13} />
            <span>Aura IA peaufine votre message ({activeAiStyleLabel})…</span>
            <small className="composer-ai-status-hint">Traitement intelligent en cours</small>
          </div>
        )}

        {/* Message Body Area */}
        <div className="composer-body-container">
          <textarea
            ref={textareaRef}
            value={body}
            onChange={e => setBody(e.target.value)}
            placeholder="Écrivez votre message ici… (utilisez ⌘↵ pour envoyer rapidement)"
            required
            readOnly={aiRefining}
            className={`composer-textarea ${aiRefining ? 'composer-textarea-refining' : ''}`}
          />
        </div>

        {/* File Input hidden */}
        <input
          type="file"
          multiple
          ref={fileInputRef}
          onChange={handleFileSelect}
          style={{ display: 'none' }}
        />

        {/* Attachments List */}
        {attachments.length > 0 && (
          <div className="composer-attachments-row">
            <span className="composer-attachments-label">
              <Icon name="paperclip" size={13} />
              {attachments.length} pièce{attachments.length > 1 ? 's' : ''} jointe{attachments.length > 1 ? 's' : ''} :
            </span>
            <div className="composer-attachments-chips">
              {attachments.map((att, idx) => (
                <div key={idx} className="composer-attachment-chip">
                  <Icon name="file-blank" size={13} />
                  <span className="composer-attachment-name" title={att.filename}>
                    {att.filename}
                  </span>
                  {att.size !== undefined && (
                    <small className="composer-attachment-size">
                      ({(att.size / 1024).toFixed(0)} Ko)
                    </small>
                  )}
                  <button
                    type="button"
                    className="composer-attachment-remove"
                    onClick={() => removeAttachment(idx)}
                    title="Retirer cette pièce jointe"
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Error notice */}
        {error && (
          <div className="composer-error-banner">
            <Icon name="help-circle" size={14} />
            <span>{error}</span>
          </div>
        )}

        {/* Schedule Panel */}
        {isScheduled && (
          <div className="composer-schedule-panel">
            <Icon name="clock" size={15} />
            <span className="composer-schedule-label">Date & heure de programmation :</span>
            <input
              type="datetime-local"
              value={scheduledTime}
              onChange={e => setScheduledTime(e.target.value)}
              className="composer-datetime-input"
            />
          </div>
        )}

        {/* Insert Document / URL Link Modal */}
        {showLinkModal && (
          <div className="composer-link-popover">
            <div className="composer-link-header">
              <Icon name="link" size={14} />
              <b>Lier un document ou insérer un lien web</b>
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                className="composer-close-btn"
                style={{ marginLeft: 'auto' }}
                aria-label="Fermer"
              >
                <Icon name="close" size={13} />
              </button>
            </div>
            <div className="composer-link-body">
              <label>
                <span>Adresse URL ou lien du document :</span>
                <input
                  type="url"
                  value={linkUrl}
                  onChange={e => setLinkUrl(e.target.value)}
                  placeholder="https://drive.google.com/... ou https://exemple.fr"
                  autoFocus
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyLink();
                    }
                  }}
                />
              </label>
              <label>
                <span>Texte à afficher (facultatif) :</span>
                <input
                  type="text"
                  value={linkText}
                  onChange={e => setLinkText(e.target.value)}
                  placeholder={linkText || 'Ex: Document PDF partagé, Rapport…'}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyLink();
                    }
                  }}
                />
              </label>
            </div>
            <div className="composer-link-footer">
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                className="composer-action-btn"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => handleApplyLink()}
                disabled={!linkUrl.trim()}
                className="composer-send-btn"
                style={{ padding: '6px 14px', fontSize: 12 }}
              >
                Insérer le lien
              </button>
            </div>
          </div>
        )}

        {/* Modal Footer */}
        <div className="composer-footer">
          <div className="composer-footer-left">
            <label
              className="composer-action-btn"
              title="Joindre un ou plusieurs fichiers"
              style={{ cursor: 'pointer', position: 'relative' }}
            >
              <Icon name="paperclip" size={14} />
              <span>Joindre</span>
              <input
                type="file"
                multiple
                onChange={handleFileSelect}
                style={{
                  position: 'absolute',
                  inset: 0,
                  opacity: 0,
                  width: '100%',
                  height: '100%',
                  cursor: 'pointer',
                }}
              />
            </label>
            <button
              type="button"
              className={`composer-action-btn ${isScheduled ? 'active' : ''}`}
              onClick={() => setIsScheduled(v => !v)}
              title="Programmer l’envoi à une date ultérieure"
            >
              <Icon name="clock" size={14} />
              <span>{isScheduled ? 'Programmé' : 'Programmer'}</span>
            </button>
            <button
              type="button"
              className="composer-action-btn"
              disabled={saving || isSaving}
              onClick={() => void saveDraft()}
              title="Sauvegarder le brouillon dans les Brouillons"
            >
              <Icon name="file-blank" size={14} />
              <span>{isSaving ? 'Sauvegarde…' : saving ? 'Enregistrement…' : 'Brouillon'}</span>
            </button>
            {lastSaveTime && !isSaving && (
              <span style={{ fontSize: 11, color: 'var(--text-tertiary, #9ca3af)', marginLeft: 6, alignSelf: 'center' }}>
                Brouillon enregistré
              </span>
            )}
          </div>

          <div className="composer-footer-right">
            <button
              type="submit"
              className="composer-send-btn"
              disabled={!to.trim() || saving}
              title="Envoyer le message (⌘ ↵)"
            >
              <span>{saving ? 'Envoi en cours…' : isScheduled ? 'Programmer' : 'Envoyer'}</span>
              <Icon name="paper-plane" size={14} />
              <kbd className="composer-kbd">⌘↵</kbd>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
