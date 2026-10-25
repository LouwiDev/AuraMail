import React from 'react';
import { Icon } from '../coolicons';
import {
  type Mail,
  type MailCategory,
  type MailViewMode,
  categoryColors,
  categoryNames,
} from '../types';

export interface MailListViewProps {
  mailViewMode: MailViewMode;
  visibleMails: Mail[];
  visibleCategories: MailCategory[];
  selectedId: number;
  setSelectedId: (id: number) => void;
  updateMail: (id: number, patch: Partial<Mail>) => void;
  onResetView: () => void;
}

export function MailListView({
  mailViewMode,
  visibleMails,
  visibleCategories,
  selectedId,
  setSelectedId,
  updateMail,
  onResetView,
}: MailListViewProps) {
  if (mailViewMode === 'bento') {
    return (
      <div className="mail-bento-grid">
        {visibleMails.length ? (
          visibleCategories.map(category => {
            const categoryMails = visibleMails.filter(m => m.category === category);
            return categoryMails.length ? (
              <section key={category} className="bento-card">
                <header className="bento-card-heading">
                  <i style={{ background: categoryColors[category] }} />
                  <span>{categoryNames[category]}</span>
                  <b>{categoryMails.length}</b>
                </header>
                <div className="bento-card-mails">
                  {categoryMails.map(mail => (
                    <article
                      key={mail.id}
                      className={`bento-mail ${selectedId === mail.id ? 'bento-mail-selected' : ''} ${mail.unread ? 'unread' : ''}`}
                    >
                      <button
                        className="bento-mail-open"
                        onClick={() => {
                          setSelectedId(mail.id);
                          updateMail(mail.id, { unread: false });
                        }}
                      >
                        <span
                          className="mail-avatar"
                          aria-hidden="true"
                          style={{
                            background: mail.color,
                            color: ['#151515', '#26252c'].includes(mail.color) ? 'white' : '#433b51',
                          }}
                        >
                          {mail.initials}
                        </span>
                        <span className="bento-mail-copy">
                          <b>{mail.sender}</b>
                          <strong>{mail.subject}</strong>
                          <small>{mail.preview}</small>
                        </span>
                        <time>{mail.time}</time>
                      </button>
                      <button
                        className={`star-button ${mail.starred ? 'starred' : ''}`}
                        aria-label={mail.starred ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                        onClick={() => updateMail(mail.id, { starred: !mail.starred })}
                      >
                        <Icon name="star" size={14} />
                      </button>
                    </article>
                  ))}
                </div>
              </section>
            ) : null;
          })
        ) : (
          <div className="empty-list">
            <span>✧</span>
            <b>Tout est à sa place.</b>
            <p>Aucun message ne correspond à cette vue.</p>
            <button onClick={onResetView}>Voir tous les messages</button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mail-list">
      {visibleMails.length ? (
        visibleMails.map(mail => (
          <article
            key={mail.id}
            className={`mail-row ${selectedId === mail.id ? 'mail-selected' : ''} ${mail.unread ? 'unread' : ''}`}
            onClick={() => {
              setSelectedId(mail.id);
              updateMail(mail.id, { unread: false });
            }}
          >
            <span className="unread-dot" aria-hidden="true" />
            <span
              className="mail-avatar"
              aria-hidden="true"
              style={{
                background: mail.color,
                color: ['#151515', '#26252c'].includes(mail.color) ? 'white' : '#433b51',
              }}
            >
              {mail.initials}
            </span>
            <div className="mail-content">
              <div className="mail-sender-line">
                <b>{mail.sender}</b>
                <time>{mail.time}</time>
              </div>
              <div className="mail-subject">{mail.subject}</div>
              <div className="mail-preview">{mail.preview}</div>
              <span className="category-chip" style={{ '--tag-color': categoryColors[mail.category] } as React.CSSProperties}>
                {categoryNames[mail.category]}
              </span>
            </div>
            <button
              className={`star-button ${mail.starred ? 'starred' : ''}`}
              aria-label={mail.starred ? 'Retirer des favoris' : 'Ajouter aux favoris'}
              onClick={event => {
                event.stopPropagation();
                updateMail(mail.id, { starred: !mail.starred });
              }}
            >
              <Icon name="star" size={15} />
            </button>
          </article>
        ))
      ) : (
        <div className="empty-list">
          <span>✧</span>
          <b>Tout est à sa place.</b>
          <p>Aucun message ne correspond à cette vue.</p>
          <button onClick={onResetView}>Voir tous les messages</button>
        </div>
      )}
    </div>
  );
}
