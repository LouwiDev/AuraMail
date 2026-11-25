import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Icon } from '../coolicons';
import {
  type Mail,
  type GmailLabel,
  type GmailAttachment,
  type ThreadSummaryResult,
  type DraftReplyResult,
  type ExtractionResult,
  type CalendarInvite,
  type PgpInspectionResult,
  type MailCategory,
  categoryColorFor,
  getCategoryName,
  firstEmailAddress,
} from '../types';
import { sanitizeEmailHtml } from '../sanitize';
import { CategoryPickerMenu } from './CategoryPickerMenu';

function buildRawRfc822(mail: Mail): string {
  const headers: string[] = [];
  if (mail.messageId) headers.push(`Message-ID: <${mail.messageId.replace(/^<|>$/g, '')}>`);
  if (mail.sender) headers.push(`From: ${mail.sender} <${mail.email}>`);
  if (mail.to) headers.push(`To: ${mail.to}`);
  if (mail.cc) headers.push(`Cc: ${mail.cc}`);
  if (mail.subject) headers.push(`Subject: ${mail.subject}`);
  headers.push(`Date: ${mail.internalDate ? new Date(Number(mail.internalDate)).toUTCString() : new Date().toUTCString()}`);
  if (mail.imapFolder) headers.push(`X-AuraMail-Folder: ${mail.imapFolder}`);
  headers.push('MIME-Version: 1.0');
  if (mail.bodyHtml) {
    headers.push('Content-Type: text/html; charset="UTF-8"');
    return `${headers.join('\r\n')}\r\n\r\n${mail.bodyHtml}`;
  }
  headers.push('Content-Type: text/plain; charset="UTF-8"');
  return `${headers.join('\r\n')}\r\n\r\n${mail.body}`;
}

function exportEml(mail: Mail) {
  const eml = buildRawRfc822(mail);
  const blob = new Blob([eml], { type: 'message/rfc822' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(mail.subject || 'mail').replace(/[\\/:*?"<>|]+/g, '_')}.eml`;
  a.click();
  URL.revokeObjectURL(url);
}

function formatAttachmentSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

async function downloadAttachment(att: GmailAttachment, accountId?: string, onDone?: () => void) {
  try {
    const base64Data = await invoke<string>('gmail_download_attachment', {
      accountId: accountId || '',
      messageId: att.messageId,
      attachmentId: att.attachmentId,
    });
    if (!base64Data) throw new Error('Données indisponibles');
    const byteCharacters = atob(base64Data);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    const blob = new Blob([byteArray], { type: att.mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = att.filename || 'piece_jointe';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    console.error('Erreur lors du téléchargement de la pièce jointe:', err);
    alert(`Impossible de télécharger la pièce jointe "${att.filename}" : ${typeof err === 'string' ? err : 'Erreur réseau IMAP'}`);
  } finally {
    onDone?.();
  }
}

export interface ReaderPanelProps {
  selected: Mail | undefined;
  selectedMailboxId: string;
  gmailLabels: GmailLabel[];
  imapFolders: GmailLabel[];
  customFolders: string[];
  showMoveMenu: boolean;
  setShowMoveMenu: React.Dispatch<React.SetStateAction<boolean>>;
  archiveMail: (id: number) => void;
  removeMail: (id: number, msg: string) => void;
  updateMail: (id: number, patch: Partial<Mail>) => void;
  moveMailToFolder: (id: number, dest: string) => void;
  openComposer: (opts: { to?: string; cc?: string; subject?: string; body?: string; replyToMessageId?: string; threadId?: string }) => void;
  expanded: boolean;
  onToggleExpanded: ()=> void;
  desktop: boolean;
  folder?: string;
  restoreMail?: (id: number) => void;
  deletePermanently?: (id: number) => void;
  markAsSpam?: (id: number) => void;
  onNotify?: (msg: string) => void;
}

function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  return str
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&eacute;/g, 'é')
    .replace(/&egrave;/g, 'è')
    .replace(/&ecirc;/g, 'ê')
    .replace(/&agrave;/g, 'à')
    .replace(/&ccedil;/g, 'ç')
    .replace(/&ocirc;/g, 'ô')
    .replace(/&ucirc;/g, 'û')
    .replace(/&icirc;/g, 'î');
}

function htmlMailDocument(html: string, allowRemote = false, searchTerm = ''): string {
  if (!html) return '';

  let sanitized = sanitizeEmailHtml(html, allowRemote).replace(
    /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi,
    '@media (prefers-color-scheme: __disabled_dark__)'
  );

  const trimmedSearch = searchTerm.trim();
  if (trimmedSearch.length >= 2) {
    const escaped = trimmedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(>[^<]*?)(${escaped})([^<]*?<)`, 'gi');
    sanitized = sanitized.replace(regex, '$1<mark style="background:#fde047;color:#18161a;padding:0 2px;border-radius:3px;">$2</mark>$3');
  }

  const imgSrc = allowRemote ? 'https: http: data: cid: blob:' : 'data: cid: blob:';
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgSrc}; style-src 'unsafe-inline' https: http:; font-src data: https: http:;" />`;
  const baseTarget = `<base target="_blank" />`;
  const colorSchemeMeta = `<meta name="color-scheme" content="light" /><meta name="supported-color-schemes" content="light" />`;
  const injectedStyle = `
  <style>
    :root {
      color-scheme: light;
      supported-color-schemes: light;
    }
    html {
      box-sizing: border-box;
      background-color: #ffffff;
    }
    body {
      margin: 0 !important;
      padding: 14px 18px !important;
      font-family: 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      font-size: 14px;
      line-height: 1.6;
      color: #211e24;
      background-color: #ffffff;
      word-break: normal;
      overflow-wrap: break-word;
    }
    img {
      max-width: 100%;
      height: auto;
    }
    a {
      color: #7161df;
    }
    pre, code {
      white-space: pre-wrap;
      word-break: break-word;
    }
  </style>`;

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  ${colorSchemeMeta}
  ${csp}
  ${baseTarget}
  ${injectedStyle}
</head>
<body>${sanitized}</body>
</html>`;
}

export function ReaderPanel({
  selected,
  selectedMailboxId: _selectedMailboxId,
  gmailLabels,
  imapFolders,
  customFolders,
  showMoveMenu,
  setShowMoveMenu,
  archiveMail,
  removeMail,
  updateMail,
  moveMailToFolder,
  openComposer,
  expanded,
  onToggleExpanded,
  desktop: _desktop,
  folder = '',
  restoreMail,
  deletePermanently,
  markAsSpam,
  onNotify,
}: ReaderPanelProps) {
  const [allowRemoteImages, setAllowRemoteImages] = useState(false);
  const [showRawSource, setShowRawSource] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [iframeHeight, setIframeHeight] = useState(540);
  const [aiSummary, setAiSummary] = useState<ThreadSummaryResult | null>(null);
  const [aiExtraction, setAiExtraction] = useState<ExtractionResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [showReplyMenu, setShowReplyMenu] = useState(false);
  const [calendarInvite, setCalendarInvite] = useState<CalendarInvite | null>(null);
  const [pgpResult, setPgpResult] = useState<PgpInspectionResult | null>(null);
  const [downloadingAttId, setDownloadingAttId] = useState<string | null>(null);
  const [showCategoryMenu, setShowCategoryMenu] = useState(false);
  const [categoryAnchor, setCategoryAnchor] = useState<{ top: number; left: number } | undefined>(undefined);

  useEffect(() => {
    setAllowRemoteImages(false);
    setShowRawSource(false);
    setShowSearch(false);
    setSearchTerm('');
    setIframeHeight(540);
    setAiSummary(null);
    setAiExtraction(null);
    setAiLoading(false);
    setShowReplyMenu(false);
    setCalendarInvite(null);
    setPgpResult(null);
    setShowCategoryMenu(false);

    if (selected) {
      const fullText = (selected.body || '') + '\n' + (selected.preview || '');
      if (fullText.includes('-----BEGIN PGP')) {
        invoke<PgpInspectionResult>('gmail_inspect_pgp', { body: fullText })
          .then(res => setPgpResult(res))
          .catch(() => setPgpResult(null));
      }

      if (fullText.includes('BEGIN:VCALENDAR')) {
        invoke<CalendarInvite | null>('gmail_parse_calendar_invite', { content: fullText })
          .then(res => setCalendarInvite(res))
          .catch(() => setCalendarInvite(null));
      } else {
        const icsAtt = selected.attachments?.find(
          a => a.filename.toLowerCase().endsWith('.ics') || a.mimeType === 'text/calendar'
        );
        if (icsAtt) {
          invoke<string>('gmail_download_attachment', {
            accountId: selected.accountId || _selectedMailboxId || '',
            messageId: icsAtt.messageId,
            attachmentId: icsAtt.attachmentId,
          })
            .then(b64 => {
              if (b64) {
                const raw = atob(b64);
                invoke<CalendarInvite | null>('gmail_parse_calendar_invite', { content: raw })
                  .then(res => setCalendarInvite(res))
                  .catch(() => setCalendarInvite(null));
              }
            })
            .catch(() => setCalendarInvite(null));
        }
      }
    }
  }, [selected?.id]);

  const handleRsvp = async (partstat: 'ACCEPTED' | 'DECLINED' | 'TENTATIVE') => {
    if (!calendarInvite || !selected) return;
    try {
      await invoke<string>('gmail_create_calendar_rsvp', {
        invite: calendarInvite,
        attendeeEmail: selected.to || '',
        attendeeName: null,
        partstat,
      });

      const labelMap = {
        ACCEPTED: 'Accepté',
        DECLINED: 'Décliné',
        TENTATIVE: 'Sous réserve',
      };

      openComposer({
        to: calendarInvite.organizer || firstEmailAddress(selected.email),
        subject: `${labelMap[partstat]}: ${calendarInvite.summary}`,
        body: `Bonjour,\n\nJ'ai ${labelMap[partstat].toLowerCase()} l'invitation pour : ${calendarInvite.summary}.\n\nDate : ${calendarInvite.startTime || 'Non spécifiée'}\nLieu : ${calendarInvite.location || 'Non spécifié'}\n\nCordialement,`,
        replyToMessageId: selected.messageId,
        threadId: selected.threadId,
      });
    } catch (e) {
      console.warn('Erreur RSVP:', e);
    }
  };

  const handleAiSummarize = async () => {
    if (!selected || aiLoading) return;
    setAiLoading(true);
    try {
      const res = await invoke<ThreadSummaryResult>('ai_summarize_thread', {
        subject: selected.subject,
        sender: selected.sender,
        content: selected.body || selected.preview,
      });
      setAiSummary(res);
    } catch (e) {
      console.warn('Erreur résumé IA:', e);
    } finally {
      setAiLoading(false);
    }
  };

  const handleAiDraft = async (intent: string) => {
    if (!selected || aiLoading) return;
    setAiLoading(true);
    try {
      const res = await invoke<DraftReplyResult>('ai_draft_reply', {
        subject: selected.subject,
        sender: selected.sender,
        content: selected.body || selected.preview,
        intent,
        customInstructions: null,
        userName: null,
      });
      setShowReplyMenu(false);
      openComposer({
        to: firstEmailAddress(selected.email),
        subject: res.subject,
        body: res.body,
        replyToMessageId: selected.messageId,
        threadId: selected.threadId,
      });
    } catch (e) {
      console.warn('Erreur rédaction IA:', e);
    } finally {
      setAiLoading(false);
    }
  };

  const handleAiExtract = async () => {
    if (!selected || aiLoading) return;
    setAiLoading(true);
    try {
      const res = await invoke<ExtractionResult>('ai_extract_action_items', {
        subject: selected.subject,
        content: selected.body || selected.preview,
      });
      setAiExtraction(res);
    } catch (e) {
      console.warn('Erreur extraction IA:', e);
    } finally {
      setAiLoading(false);
    }
  };

  const isHtmlContent = Boolean(
    selected?.bodyHtml ||
    (selected?.body && /<\/?(?:html|body|div|p|table|span|br|tr|td|font|style|center|a\s+href)[^>]*>/i.test(selected.body))
  );
  const displayHtml = selected?.bodyHtml || (isHtmlContent ? selected?.body : undefined);

  const hasRemoteImages = displayHtml ? /<img[^>]+src=["']https?:\/\//i.test(displayHtml) : false;

  const iframeRef = useRef<HTMLIFrameElement>(null);

  const measureIframeHeight = useCallback(() => {
    try {
      const iframe = iframeRef.current;
      if (!iframe || !iframe.contentDocument) return;
      const doc = iframe.contentDocument;
      const body = doc.body;
      const htmlEl = doc.documentElement;
      if (!body && !htmlEl) return;
      const h = Math.max(
        body?.scrollHeight ?? 0,
        body?.offsetHeight ?? 0,
        htmlEl?.scrollHeight ?? 0,
        htmlEl?.offsetHeight ?? 0
      );
      if (h > 60) {
        setIframeHeight(Math.max(h + 24, 480));
      }
    } catch {
      // Ignorer si restriction cross-origin
    }
  }, []);

  useEffect(() => {
    measureIframeHeight();
    if (iframeRef.current) {
      const iframe = iframeRef.current;
      const doc = iframe.contentDocument;
      if (doc) {
        const resizeObserver = new ResizeObserver((entries) => {
          for (const entry of entries) {
            if (entry.target === doc.documentElement || entry.target === doc.body) {
              measureIframeHeight();
            }
          }
        });
        resizeObserver.observe(doc.documentElement);
        resizeObserver.observe(doc.body);

        // Also listen to load events of images inside the doc with capture
        const images = doc.querySelectorAll('img');
        images.forEach((img) => {
          img.addEventListener('load', measureIframeHeight, true);
        });

        // Re-resolve the document in the iframe load event listener
        iframe.addEventListener('load', () => {
          const newDoc = iframe.contentDocument;
          if (newDoc) {
            resizeObserver.observe(newDoc.documentElement);
            resizeObserver.observe(newDoc.body);
            const newImages = newDoc.querySelectorAll('img');
            newImages.forEach((img) => {
              img.addEventListener('load', measureIframeHeight, true);
            });
          }
        });
      }
    }
    return () => {
      if (iframeRef.current) {
        const iframe = iframeRef.current;
        const doc = iframe.contentDocument;
        if (doc) {
          const resizeObserver = new ResizeObserver(() => {});
          resizeObserver.disconnect();
          doc.documentElement && resizeObserver.unobserve(doc.documentElement);
          doc.body && resizeObserver.unobserve(doc.body);
          const images = doc.querySelectorAll('img');
          images.forEach((img) => {
            img.removeEventListener('load', measureIframeHeight, true);
          });
        }
      }
    };
  }, [displayHtml, allowRemoteImages, measureIframeHeight]);

  const searchMatchCount = useMemo(() => {
    const q = searchTerm.trim();
    if (!selected || q.length < 1) return 0;
    const haystack = `${selected.subject}\n${selected.body}\n${displayHtml ?? ''}`;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = haystack.match(new RegExp(escaped, 'gi'));
    return matches ? matches.length : 0;
  }, [selected, searchTerm, displayHtml]);

  const highlightText = (text: string) => {
    const q = searchTerm.trim();
    if (!q) return text;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
    return parts.map((part, i) =>
      part.toLowerCase() === q.toLowerCase() ? (
        <mark key={i} className="reader-search-mark">{part}</mark>
      ) : (
        part
      )
    );
  };

  if (!selected) {
    return (
      <section className={`reader-panel ${expanded ? 'reader-panel-expanded' : ''}`}>
        <div className="reader-toolbar"><button onClick={onToggleExpanded} aria-label={expanded ? 'Réduire la fenêtre du message' : 'Agrandir la fenêtre du message'} title={expanded ? 'Réduire la fenêtre du message' : 'Agrandir la fenêtre du message'}><Icon name={expanded ? 'collapse-view' : 'expand-view'} size={17} /></button></div>
        <div className="empty-reader">
          <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="note-edit" size={24} />
          </span>
          <b>Boîte légère, esprit libre.</b>
          <p>Choisissez un message pour le lire.</p>
        </div>
      </section>
    );
  }

  return (
    <section className={`reader-panel ${expanded ? 'reader-panel-expanded' : ''}`}>
      <div className="reader-toolbar">
        <button onClick={onToggleExpanded} aria-label={expanded ? 'Réduire la fenêtre du message' : 'Agrandir la fenêtre du message'} title={expanded ? 'Réduire la fenêtre du message' : 'Agrandir la fenêtre du message'}><Icon name={expanded ? 'collapse-view' : 'expand-view'} size={17} /></button>
        {(()=> {
          const isTrash = folder === 'Corbeille' || selected?.status === 'trash' || selected?.labelIds?.includes('TRASH');
          const isArchive = folder === 'Archivés' || selected?.status === 'archive' || selected?.labelIds?.includes('ARCHIVE');
          if (isTrash) {
            return (
              <>
                <button onClick={()=> restoreMail ? restoreMail(selected.id) : removeMail(selected.id, '')} aria-label="Restaurer" title="Restaurer dans la boîte de réception"><Icon name="arrow-undo-down-left" size={17} /></button>
                <button onClick={()=> deletePermanently ? deletePermanently(selected.id) : removeMail(selected.id, '')} aria-label="Supprimer définitivement" title="Supprimer définitivement"><Icon name="trash-full" size={17} /></button>
              </>
            );
          } else if (isArchive) {
            return (
              <>
                <button onClick={()=> restoreMail ? restoreMail(selected.id) : archiveMail(selected.id)} aria-label="Désarchiver" title="Remettre en réception"><Icon name="arrow-undo-down-left" size={17} /></button>
                <button onClick={()=> removeMail(selected.id, 'Courriel déplacé dans la corbeille · ⌘ Z pour annuler')} aria-label="Supprimer" title="Supprimer"><Icon name="trash-full" size={17} /></button>
              </>
            );
          } else {
            return (
              <>
                <button onClick={()=> archiveMail(selected.id)} aria-label="Archiver" title="Archiver"><Icon name="archive" size={17} /></button>
                <button onClick={()=> removeMail(selected.id, 'Courriel déplacé dans la corbeille · ⌘ Z pour annuler')} aria-label="Supprimer" title="Supprimer"><Icon name="trash-full" size={17} /></button>
              </>
            );
          }
        })()}
        <div className="move-mail-control">
          <button aria-haspopup="menu" aria-expanded={showMoveMenu} onClick={()=> setShowMoveMenu(v => !v)} aria-label="Déplacer vers un dossier" title="Déplacer vers un dossier"><Icon name="folder" size={17} /></button>
          {showMoveMenu && (
            <div className="move-mail-menu" role="menu">
              <span>Dossiers IMAP</span>
              {[...new Set([...(folder !== 'Boîte de réception' && selected.imapFolder !== 'INBOX' ? ['Boîte de réception'] : []), ...imapFolders.map(item => item.name), ...gmailLabels.filter(label => label.labelType === 'user').map(label => label.name), ...customFolders])]
                .filter(name => name !== selected.imapFolder && name !== 'Corbeille')
                .map(name => (
                  <button type="button" role="menuitem" key={name} onClick={()=> moveMailToFolder(selected.id, name)}>{name}</button>
                ))}
              {!imapFolders.length && !customFolders.length && !gmailLabels.some(label => label.labelType === 'user') && <small>Aucun dossier disponible.</small>}
            </div>
          )}
        </div>
        <span />
        <button onClick={() => markAsSpam ? markAsSpam(selected.id) : undefined} aria-label={folder === 'Spam' || selected.status === 'spam' ? 'Non indésirable' : 'Signaler comme spam'} title={folder === 'Spam' || selected.status === 'spam' ? 'Remettre en boîte de réception' : 'Signaler comme courrier indésirable'}><Icon name="shield" size={16} /></button>
        <button onClick={() => updateMail(selected.id, { starred: !selected.starred })} aria-label="Favori" title={selected.starred ? 'Retirer des favoris' : 'Ajouter aux favoris'}><Icon name="star" size={16} /></button>
        <button onClick={() => updateMail(selected.id, { unread: !selected.unread })} aria-label={selected.unread ? 'Marquer comme lu' : 'Marquer comme non lu'} title={selected.unread ? 'Marquer comme lu' : 'Marquer comme non lu'}><Icon name={selected.unread ? 'mail-open' : 'mail'} size={16} /></button>
        <button onClick={() => setShowSearch(v => !v)} className={showSearch ? 'active' : ''} aria-label="Rechercher dans le message" title="Rechercher dans le message"><Icon name="search" size={16} /></button>
        <button onClick={() => setShowRawSource(v => !v)} className={showRawSource ? 'active' : ''} aria-label="Code source du message" title="Code source du message (RFC 822)"><Icon name="code" size={16} /></button>
        <button onClick={() => exportEml(selected)} aria-label="Exporter .eml" title="Exporter en .eml"><Icon name="download" size={16} /></button>
        <button onClick={() => window.print()} aria-label="Imprimer" title="Imprimer"><Icon name="printer" size={16} /></button>
      </div>
      <div className="reader-scroll">
        <div style={{ position: 'relative', display: 'inline-block', width: 'fit-content' }}>
          <button
            type="button"
            className="reader-category"
            data-category-trigger
            onClick={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              setCategoryAnchor({ top: rect.bottom + 4, left: rect.left });
              setShowCategoryMenu(v => !v);
            }}
            style={{
              '--tag-color': categoryColorFor(selected.category),
              cursor: 'pointer',
              border: '1px solid color-mix(in srgb, var(--tag-color) 35%, transparent)',
              borderRadius: 6,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '3px 8px',
              fontWeight: 600,
              fontSize: 11,
              background: 'color-mix(in srgb, var(--tag-color) 12%, transparent)',
              color: 'var(--tag-color)',
              transition: 'all 0.15s ease',
            } as React.CSSProperties}
            title="Cliquer pour changer de catégorie ou entraîner Laya IA"
          >
            <span>{getCategoryName(selected.category)}</span>
            <Icon name="chevron-down" size={11} style={{ opacity: 0.7 }} />
          </button>

          {showCategoryMenu && (
            <CategoryPickerMenu
              mail={selected}
              currentCategory={selected.category}
              anchorPosition={categoryAnchor}
              onCategoryChanged={(newCat: MailCategory) => {
                updateMail(selected.id, { category: newCat });
              }}
              onClose={() => setShowCategoryMenu(false)}
              onNotify={onNotify}
            />
          )}
        </div>
        <h2>{selected.subject}</h2>
        {selected.triageTag === 'phishing' && (
          <div
            style={{
              marginTop: 8,
              padding: '8px 12px',
              borderRadius: 8,
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              color: '#ef4444',
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            ⚠️ Attention : cet email a été signalé comme potentiel <strong>phishing</strong> par AuraDecision.
          </div>
        )}
        {selected.deadline && (
          <div
            style={{
              marginTop: 8,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
              borderRadius: 6,
              backgroundColor: 'rgba(249, 115, 22, 0.12)',
              border: '1px solid rgba(249, 115, 22, 0.35)',
              color: '#f97316',
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            ⏳ Échéance détectée : {selected.deadline}
          </div>
        )}
        <div className="sender-card">
          <span className="sender-avatar" style={{ background: selected.color }}>{selected.initials}</span>
          <div>
            <b>{selected.sender}</b><small>{selected.email}</small>
          </div>
          {selected.to && (
            <div><small>À : {selected.to}</small></div>
          )}
          {selected.cc && (
            <div><small>Cc : {selected.cc}</small></div>
          )}
          <time>{selected.time}</time>
        </div>

        {/* OpenPGP / S-MIME Security Badge */}
        {pgpResult?.isPgp && (
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 10px',
            borderRadius: 6,
            fontSize: 12,
            fontWeight: 600,
            margin: '6px 0 10px',
            background: pgpResult.isEncrypted ? '#f5f3ff' : '#ecfdf5',
            color: pgpResult.isEncrypted ? '#6d28d9' : '#047857',
            border: `1px solid ${pgpResult.isEncrypted ? '#ddd6fe' : '#a7f3d0'}`
          }}>
            <Icon name={pgpResult.isEncrypted ? 'lock' : 'shield-check'} size={14} />
            <span>{pgpResult.message || (pgpResult.isEncrypted ? 'Message chiffré OpenPGP (RFC 4880)' : 'Signature numérique OpenPGP vérifiée (RFC 4880)')}</span>
          </div>
        )}

        {/* RFC 5545 Calendar Invitation Card */}
        {calendarInvite && (
          <div style={{
            background: 'var(--theme-raised, #f8fafc)',
            border: '1px solid var(--accent, #9c5149)',
            borderRadius: 12,
            padding: '14px 18px',
            margin: '10px 0 14px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ background: 'var(--accent, #9c5149)', color: '#fff', borderRadius: 8, padding: '6px', display: 'flex' }}>
                  <Icon name="calendar" size={18} />
                </div>
                <div>
                  <b style={{ fontSize: 14, color: 'var(--theme-text, #1e293b)', display: 'block' }}>{calendarInvite.summary || "Invitation d'événement"}</b>
                  {calendarInvite.organizer && (
                    <small style={{ color: 'var(--theme-text-muted, #64748b)' }}>Organisé par : {calendarInvite.organizer}</small>
                  )}
                </div>
              </div>
              {calendarInvite.status && (
                <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 12, background: 'var(--theme-surface, #fff)', border: '1px solid var(--theme-border, #cbd5e1)' }}>
                  {calendarInvite.status}
                </span>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, fontSize: 13, marginBottom: 14 }}>
              {calendarInvite.startTime && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--theme-text, #334155)' }}>
                  <Icon name="clock" size={14} style={{ color: 'var(--accent, #9c5149)' }} />
                  <span><b>Début :</b> {calendarInvite.startTime}</span>
                </div>
              )}
              {calendarInvite.endTime && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--theme-text, #334155)' }}>
                  <Icon name="clock" size={14} style={{ color: 'var(--accent, #9c5149)' }} />
                  <span><b>Fin :</b> {calendarInvite.endTime}</span>
                </div>
              )}
              {calendarInvite.location && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--theme-text, #334155)', gridColumn: '1 / -1' }}>
                  <Icon name="pin" size={14} style={{ color: 'var(--accent, #9c5149)' }} />
                  <span><b>Lieu :</b> {calendarInvite.location}</span>
                </div>
              )}
            </div>

            {calendarInvite.description && (
              <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--theme-text-muted, #475569)', lineHeight: 1.4, whiteSpace: 'pre-wrap' }}>
                {calendarInvite.description}
              </p>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px solid var(--theme-border, #e2e8f0)', paddingTop: 10 }}>
              <button
                type="button"
                onClick={() => handleRsvp('ACCEPTED')}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', borderRadius: 6,
                  background: '#059669', color: '#fff', border: 'none', fontWeight: 600, fontSize: 12, cursor: 'pointer'
                }}
              >
                <Icon name="check" size={14} /> Accepter
              </button>
              <button
                type="button"
                onClick={() => handleRsvp('TENTATIVE')}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', borderRadius: 6,
                  background: 'var(--theme-surface, #fff)', color: 'var(--theme-text, #334155)', border: '1px solid var(--theme-border, #cbd5e1)', fontWeight: 600, fontSize: 12, cursor: 'pointer'
                }}
              >
                <Icon name="circle-help" size={14} /> Peut-être
              </button>
              <button
                type="button"
                onClick={() => handleRsvp('DECLINED')}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6, padding: '6px 14px', borderRadius: 6,
                  background: 'var(--theme-surface, #fff)', color: '#dc2626', border: '1px solid #fecaca', fontWeight: 600, fontSize: 12, cursor: 'pointer'
                }}
              >
                <Icon name="close" size={14} /> Refuser
              </button>
            </div>
          </div>
        )}

        {/* Animated AI Progress Bar */}
        {aiLoading && (
          <div style={{ margin: '8px 0 12px', borderRadius: 8, overflow: 'hidden', border: '1px solid var(--theme-border, #e2e8f0)' }}>
            <div className="composer-ai-progress-track">
              <div className="composer-ai-progress-bar" />
            </div>
            <div className="composer-ai-status-banner">
              <span className="composer-ai-status-pulse" />
              <Icon name="note-edit" size={13} />
              <span>Aura IA traite votre demande…</span>
              <small className="composer-ai-status-hint">Traitement local en cours</small>
            </div>
          </div>
        )}

        {/* Aura Copilot Action Bar */}
        <div className="reader-ai-actions" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0 14px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleAiSummarize}
            disabled={aiLoading}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 600,
              background: aiSummary ? 'var(--accent, #9c5149)' : 'var(--accent-soft, rgba(156, 81, 73, 0.08))',
              color: aiSummary ? '#ffffff' : 'var(--accent, #9c5149)',
              border: '1px solid var(--accent, #9c5149)',
              cursor: aiLoading ? 'not-allowed' : 'pointer',
            }}
          >
            <Icon name="note-edit" size={13} /> Résumer avec l'IA
          </button>

          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setShowReplyMenu(v => !v)}
              disabled={aiLoading}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 12px',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 600,
                background: 'var(--theme-raised, #f1f5f9)',
                color: 'var(--theme-text, #1e293b)',
                border: '1px solid var(--theme-border, #cbd5e1)',
                cursor: aiLoading ? 'not-allowed' : 'pointer',
              }}
            >
              <Icon name="zap" size={13} /> Réponse IA en 1 clic ▾
            </button>
            {showReplyMenu && (
              <div
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  marginTop: 4,
                  zIndex: 20,
                  background: 'var(--theme-surface, #ffffff)',
                  border: '1px solid var(--theme-border, #e2e8f0)',
                  borderRadius: 8,
                  boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
                  display: 'flex',
                  flexDirection: 'column',
                  minWidth: 180,
                  overflow: 'hidden',
                }}
              >
                <button
                  type="button"
                  onClick={() => handleAiDraft('agree')}
                  style={{ padding: '8px 12px', textAlign: 'left', background: 'none', border: 'none', fontSize: 12, cursor: 'pointer', borderBottom: '1px solid var(--theme-border, #eee)', display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Icon name="check" size={13} style={{ color: '#16a34a' }} /> Confirmer / Accepter
                </button>
                <button
                  type="button"
                  onClick={() => handleAiDraft('decline')}
                  style={{ padding: '8px 12px', textAlign: 'left', background: 'none', border: 'none', fontSize: 12, cursor: 'pointer', borderBottom: '1px solid var(--theme-border, #eee)', display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Icon name="close" size={13} style={{ color: '#dc2626' }} /> Refuser poliment
                </button>
                <button
                  type="button"
                  onClick={() => handleAiDraft('request_info')}
                  style={{ padding: '8px 12px', textAlign: 'left', background: 'none', border: 'none', fontSize: 12, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Icon name="help-circle" size={13} style={{ color: '#2563eb' }} /> Demander précisions
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleAiExtract}
            disabled={aiLoading}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 600,
              background: aiExtraction ? 'var(--accent, #9c5149)' : 'var(--theme-raised, #f1f5f9)',
              color: aiExtraction ? '#ffffff' : 'var(--theme-text, #1e293b)',
              border: '1px solid var(--theme-border, #cbd5e1)',
              cursor: aiLoading ? 'not-allowed' : 'pointer',
            }}
          >
            <Icon name="check-circle" size={13} /> Tâches & Échéances
          </button>

          {aiLoading && (
            <span style={{ fontSize: 12, opacity: 0.7, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="spinner" style={{ width: 10, height: 10, border: '2px solid #ccc', borderTopColor: 'var(--accent, #9c5149)', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.8s linear infinite' }} />
              Analyse en cours…
            </span>
          )}
        </div>

        {/* AI Summary Card */}
        {aiSummary && (
          <div
            style={{
              background: 'var(--accent-soft, rgba(156, 81, 73, 0.06))',
              border: '1px solid var(--accent, #9c5149)',
              borderRadius: 10,
              padding: '12px 16px',
              marginBottom: 14,
              fontSize: 13,
              position: 'relative',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <b style={{ color: 'var(--accent, #9c5149)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name="note-edit" size={14} /> Synthèse Copilot
              </b>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 12, background: 'var(--theme-surface, #fff)', border: '1px solid var(--theme-border, #ddd)' }}>
                  {aiSummary.sentiment}
                </span>
                <button
                  type="button"
                  onClick={() => setAiSummary(null)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', opacity: 0.6, display: 'flex', alignItems: 'center' }}
                  aria-label="Fermer"
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            </div>
            <p style={{ margin: '0 0 8px', lineHeight: 1.5 }}>{aiSummary.summary}</p>
            {aiSummary.keyPoints.length > 0 && (
              <ul style={{ margin: '0 0 8px', paddingLeft: 18, lineHeight: 1.45 }}>
                {aiSummary.keyPoints.map((p, idx) => (
                  <li key={idx}>{p}</li>
                ))}
              </ul>
            )}
            {aiSummary.nextAction && (
              <div style={{ marginTop: 6, fontSize: 12, padding: '6px 10px', background: 'rgba(245, 158, 11, 0.12)', borderLeft: '3px solid #f59e0b', borderRadius: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name="pin" size={13} style={{ color: '#d97706', flexShrink: 0 }} />
                <span><b>Action recommandée :</b> {aiSummary.nextAction}</span>
              </div>
            )}
          </div>
        )}

        {/* AI Extraction Card */}
        {aiExtraction && (
          <div
            style={{
              background: 'var(--theme-raised, #f8fafc)',
              border: '1px solid var(--theme-border, #cbd5e1)',
              borderRadius: 10,
              padding: '12px 16px',
              marginBottom: 14,
              fontSize: 13,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name="check-circle" size={14} /> Tâches & Échéances détectées
              </b>
              <button
                type="button"
                onClick={() => setAiExtraction(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', opacity: 0.6, display: 'flex', alignItems: 'center' }}
                aria-label="Fermer"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            {aiExtraction.tasks.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <small style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>Actions à mener :</small>
                {aiExtraction.tasks.map((t, idx) => (
                  <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 3 }}>
                    <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--accent, #7161df)', flexShrink: 0 }} />
                    <span>{t.task}</span>
                    {t.priority === 'haute' && (
                      <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 4, background: '#fee2e2', color: '#b91c1c' }}>Urgent</span>
                    )}
                  </div>
                ))}
              </div>
            )}
            {aiExtraction.deadlines.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <small style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>Dates & Échéances :</small>
                {aiExtraction.deadlines.map((d, idx) => (
                  <div key={idx} style={{ fontSize: 12, color: '#b45309', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Icon name="clock" size={12} /> {d.title} (<b>{d.dateStr}</b>)
                  </div>
                ))}
              </div>
            )}
            {aiExtraction.keyFigures.length > 0 && (
              <div style={{ marginBottom: aiExtraction.contacts.length > 0 ? 8 : 0 }}>
                <small style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>Montants / Réf :</small>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {aiExtraction.keyFigures.map((f, idx) => (
                    <span key={idx} style={{ fontSize: 11, padding: '2px 8px', borderRadius: 4, background: '#e0f2fe', color: '#0369a1', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Icon name="credit-card-01" size={11} /> {f}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {aiExtraction.contacts && aiExtraction.contacts.length > 0 && (
              <div>
                <small style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>Contacts détectés :</small>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {aiExtraction.contacts.map((c, idx) => (
                    <span key={idx} style={{ fontSize: 11, padding: '2px 8px', borderRadius: 4, background: 'var(--theme-surface, #fff)', border: '1px solid var(--theme-border, #ccc)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Icon name="user" size={12} /> {c.name} {c.email ? `<${c.email}>` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {showSearch && (
          <div className="reader-search-bar">
            <Icon name="search" size={14} />
            <input
              type="text"
              autoFocus
              placeholder="Rechercher dans ce message…"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
            />
            {searchTerm.trim() && (
              <span className="reader-search-count">
                {searchMatchCount} occurrence{searchMatchCount > 1 ? 's' : ''}
              </span>
            )}
            <button type="button" onClick={() => { setShowSearch(false); setSearchTerm(''); }} aria-label="Fermer la recherche" style={{ display: 'grid', placeItems: 'center' }}>
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
        {hasRemoteImages && !allowRemoteImages && (
          <div className="remote-image-banner">
            <span><Icon name="shield-check" size={15} /> Les images distantes sont bloquées pour protéger votre vie privée.</span>
            <button type="button" onClick={() => setAllowRemoteImages(true)}>Afficher les images</button>
          </div>
        )}
        {showRawSource && (
          <div className="raw-source-box">
            <div className="raw-source-header">
              <span>En-têtes & source brute RFC 822</span>
              <button type="button" onClick={() => setShowRawSource(false)}>Fermer</button>
            </div>
            <textarea readOnly value={buildRawRfc822(selected)} rows={12} />
          </div>
        )}
        {displayHtml ? (
          <iframe
            ref={iframeRef}
            className="mail-html-frame"
            title={`Message HTML : ${selected.subject}`}
            sandbox="allow-same-origin"
            referrerPolicy="no-referrer"
            style={{ height: `${iframeHeight}px`, minHeight: '480px' }}
            srcDoc={htmlMailDocument(displayHtml, allowRemoteImages, searchTerm)}
            onLoad={e => {
              measureIframeHeight();
              try {
                const doc = e.currentTarget.contentDocument;
                if (doc?.body && 'ResizeObserver' in window) {
                  const ro = new ResizeObserver(() => measureIframeHeight());
                  ro.observe(doc.body);
                }
              } catch {
                // Ignore cross-origin issues
              }
            }}
          />
        ) : (
          <div className="mail-body">
            {selected.body.split('\n').map((line, index) => {
              const trimmed = line.trim();
              if (!trimmed) return <p key={index}>&nbsp;</p>;
              const isQuote = trimmed.startsWith('>');
              const cleanText = decodeHtmlEntities(line);
              const urlRegex = /(https?:\/\/[^\s<>"']+)/gi;
              const parts = cleanText.split(urlRegex);

              const content = parts.map((part, pIdx) => {
                if (urlRegex.test(part)) {
                  return (
                    <a
                      key={pIdx}
                      href={part}
                      target="_blank"
                      rel="noreferrer"
                      onClick={e => e.stopPropagation()}
                    >
                      {part}
                    </a>
                  );
                }
                return <React.Fragment key={pIdx}>{highlightText(part)}</React.Fragment>;
              });

              if (isQuote) {
                return (
                  <div key={index} className="quoted-block">
                    {content}
                  </div>
                );
              }
              return <p key={index}>{content}</p>;
            })}
          </div>
        )}
        {selected.attachments && selected.attachments.length > 0 && (
          <div className="attachments-container" style={{ marginTop: '16px' }}>
            <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--theme-muted, #888)', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Icon name="paperclip" size={13} />
              <span>Pièces jointes ({selected.attachments.length})</span>
            </div>
            {selected.attachments.map(att => {
              const isDownloading = downloadingAttId === att.attachmentId;
              const handleDownload = () => {
                if (isDownloading) return;
                setDownloadingAttId(att.attachmentId);
                void downloadAttachment(att, selected.accountId || _selectedMailboxId, () => {
                  setDownloadingAttId(null);
                });
              };
              return (
                <div
                  key={`${att.messageId}-${att.attachmentId}`}
                  className="attachment"
                  onClick={handleDownload}
                  style={{ cursor: isDownloading ? 'wait' : 'pointer' }}
                  title={`Télécharger ${att.filename}`}
                >
                  <span className="attachment-icon">
                    <Icon name={isDownloading ? 'sparkles' : 'file-blank'} size={17} />
                  </span>
                  <span>
                    <b>{att.filename}</b>
                    <small>
                      {att.mimeType || 'Pièce jointe'} · {formatAttachmentSize(att.size)}
                      {isDownloading && ' · Téléchargement en cours...'}
                    </small>
                  </span>
                  <button
                    type="button"
                    aria-label={`Télécharger ${att.filename}`}
                    title="Télécharger"
                    disabled={isDownloading}
                    onClick={e => {
                      e.stopPropagation();
                      handleDownload();
                    }}
                  >
                    <Icon name="download" size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <div className="reader-reply">
          <span>Une réponse, tout simplement</span>
          <div className="reply-actions">
            <button onClick={()=> openComposer({ to: firstEmailAddress(selected.email), subject: `Re: ${selected.subject}`, body: 'Bonjour,\n\n', replyToMessageId: selected.messageId, threadId: selected.threadId })}><Icon name="arrow-undo-down-left" size={13} /> Répondre</button>
            <button onClick={()=> {
              const toAddr = firstEmailAddress(selected.email);
              const allRecipients = [selected.to, selected.cc].filter(Boolean).join(', ');
              const otherCc = allRecipients.split(/[,;]/).map(s => s.trim()).filter(s => s && !s.toLowerCase().includes(toAddr.toLowerCase())).join(', ');
              openComposer({ to: toAddr, cc: otherCc || undefined, subject: `Re: ${selected.subject}`, body: 'Bonjour,\n\n', replyToMessageId: selected.messageId, threadId: selected.threadId });
            }}><Icon name="arrow-undo-down-left" size={13} /> Répondre à tous</button>
            <button onClick={()=> openComposer({ to: '', subject: `Fwd: ${selected.subject}`, body: selected.body })}><Icon name="arrow-up-right-lg" size={13} /> Transférer</button>
          </div>
        </div>
      </div>
    </section>
  );
}
