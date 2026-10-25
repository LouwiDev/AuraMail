import React from 'react';
import { Icon } from '../coolicons';
import {
  type Mail,
  type GmailLabel,
  categoryColors,
  categoryNames,
  firstEmailAddress,
} from '../types';

export interface ReaderPanelProps {
  selected: Mail | undefined;
  selectedMailboxId: string;
  gmailLabels: GmailLabel[];
  customFolders: string[];
  showMoveMenu: boolean;
  setShowMoveMenu: React.Dispatch<React.SetStateAction<boolean>>;
  archiveMail: (id: number) => void;
  removeMail: (id: number, msg: string) => void;
  updateMail: (id: number, patch: Partial<Mail>) => void;
  moveMailToFolder: (id: number, dest: string) => void;
  openComposer: (opts: { to?: string; subject?: string; body?: string; replyToMessageId?: string; threadId?: string }) => void;
}

export function ReaderPanel({
  selected,
  selectedMailboxId: _selectedMailboxId,
  gmailLabels,
  customFolders,
  showMoveMenu,
  setShowMoveMenu,
  archiveMail,
  removeMail,
  updateMail,
  moveMailToFolder,
  openComposer,
}: ReaderPanelProps) {
  if (!selected) {
    return (
      <section className="reader-panel">
        <div className="empty-reader">
          <span>✧</span>
          <b>Boîte légère, esprit libre.</b>
          <p>Choisissez un message pour le lire.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="reader-panel">
      <div className="reader-toolbar">
        <button onClick={() => archiveMail(selected.id)} aria-label="Archiver" title="Archiver">
          <Icon name="archive" size={17} />
        </button>
        <button onClick={() => removeMail(selected.id, 'Courriel déplacé dans la corbeille · ⌘ Z pour annuler')} aria-label="Supprimer" title="Supprimer">
          <Icon name="trash-full" size={17} />
        </button>
        <div className="move-mail-control">
          <button onClick={() => setShowMoveMenu(v => !v)} aria-label="Déplacer vers un dossier" title="Déplacer vers un dossier">
            <Icon name="folder" size={17} />
          </button>
          {showMoveMenu && (
            <div className="move-mail-menu" role="menu">
              <span>Dossiers</span>
              {[...customFolders, ...gmailLabels.filter(l => l.labelType === 'user').map(l => l.name)].map(name => (
                <button type="button" role="menuitem" key={name} onClick={() => moveMailToFolder(selected.id, name)}>
                  {name}
                </button>
              ))}
            </div>
          )}
        </div>
        <span />
        <button onClick={() => updateMail(selected.id, { starred: !selected.starred })} aria-label="Favori">
          <Icon name="star" size={16} />
        </button>
        <button onClick={() => updateMail(selected.id, { unread: !selected.unread })} aria-label={selected.unread ? 'Marquer comme lu' : 'Marquer comme non lu'}>
          <Icon name={selected.unread ? 'mail-open' : 'mail'} size={16} />
        </button>
      </div>
      <div className="reader-scroll">
        <span className="reader-category" style={{ '--tag-color': categoryColors[selected.category] } as React.CSSProperties}>
          {categoryNames[selected.category]}
        </span>
        <h2>{selected.subject}</h2>
        <div className="sender-card">
          <span className="sender-avatar" style={{ background: selected.color }}>{selected.initials}</span>
          <div>
            <b>{selected.sender}</b>
            <small>{selected.email}</small>
          </div>
          <time>{selected.time}</time>
        </div>
        <div className="mail-body">
          {selected.body.split('\n').map((line, index) => (
            <p key={index}>{line || '\u00a0'}</p>
          ))}
        </div>
        {selected.attachments?.map(att => (
          <div key={`${att.messageId}-${att.attachmentId}`} className="attachment">
            <span className="attachment-icon"><Icon name="file-blank" size={17} /></span>
            <span><b>{att.filename}</b><small>{att.mimeType || 'Pièce jointe'} · {(att.size / 1024).toFixed(0)} Ko</small></span>
          </div>
        ))}
        <div className="reader-reply">
          <span>Une réponse, tout simplement</span>
          <div className="reply-actions">
            <button onClick={() => openComposer({ to: firstEmailAddress(selected.email), subject: `Re: ${selected.subject}`, body: 'Bonjour,\n\n', replyToMessageId: selected.messageId, threadId: selected.threadId })}>
              <Icon name="arrow-undo-down-left" size={13} /> Répondre
            </button>
            <button onClick={() => openComposer({ to: '', subject: `Fwd: ${selected.subject}`, body: `${selected.body}` })}>
              <Icon name="arrow-up-right-lg" size={13} /> Transférer
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}