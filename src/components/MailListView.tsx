import React, { useEffect, useState, useMemo } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Icon } from '../coolicons';
import {
  type Mail,
  type MailCategory,
  type MailViewMode,
  categoryColorFor,
  getCategoryName,
  firstEmailAddress,
} from '../types';
import { CategoryPickerMenu } from './CategoryPickerMenu';

export interface MailListViewProps {
  mailViewMode: MailViewMode;
  visibleMails: Mail[];
  visibleCategories: MailCategory[];
  selectedId: number;
  setSelectedId: (id: number) => void;
  updateMail: (id: number, patch: Partial<Mail>) => void;
  onResetView: () => void;
  onViewModeChange: (mode: MailViewMode) => void;
  viewScope: string;
  folder?: string;
  totalCount?: number;
  archiveMail?: (id: number) => void;
  removeMail?: (id: number, msg: string) => void;
  restoreMail?: (id: number) => void;
  deletePermanently?: (id: number) => void;
  emptyTrash?: () => void;
  onOpenDraft?: (mail: Mail) => void;
  openComposer?: (opts: { to?: string; cc?: string; subject?: string; body?: string; replyToMessageId?: string; threadId?: string }) => void;
  markAsSpam?: (id: number) => void;
  hasMore?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  onNotify?: (msg: string) => void;
  activeAccountId?: string;
}

export function MailListView({
  mailViewMode,
  visibleMails,
  visibleCategories,
  selectedId,
  setSelectedId,
  updateMail,
  onResetView,
  onViewModeChange,
  viewScope,
  folder = '',
  totalCount,
  archiveMail,
  removeMail,
  restoreMail,
  deletePermanently,
  emptyTrash,
  onOpenDraft,
  openComposer,
  markAsSpam,
  hasMore,
  onLoadMore,
  loadingMore,
  onNotify,
  activeAccountId,
}: MailListViewProps) {
  const handleContextMenu = (event: React.MouseEvent, mailId: number) => {
    event.preventDefault();
    setContextMenu({ mailId, x: event.clientX, y: event.clientY });
  };
  const closeContextMenu = () => setContextMenu(null);

  const [contextMenu, setContextMenu] = useState<{mailId: number, x: number, y: number} | null>(null);
  const [categoryPickerTarget, setCategoryPickerTarget] = useState<{ mail: Mail; anchor: { top: number; left: number } } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [sortOption, setSortOption] = useState<'date-desc' | 'date-asc' | 'sender' | 'unread'>('date-desc');
  const [quickFilter, setQuickFilter] = useState<'all' | 'unread' | 'attachments' | 'starred'>('all');
  const [openCategory, setOpenCategory] = useState<MailCategory | null>(null);

  useEffect(() => {
    setSelectedIds(new Set());
    setOpenCategory(null);
  }, [viewScope, folder]);


  const processedMails = useMemo(() => {
    let filtered = visibleMails;
    if (quickFilter !== 'all') {
      filtered = filtered.filter(m => {
        if (quickFilter === 'unread') return m.unread;
        if (quickFilter === 'attachments') return Boolean(m.hasAttachments || (m.attachments && m.attachments.length > 0));
        if (quickFilter === 'starred') return m.starred;
        return true;
      });
    }
    return [...filtered].sort((a, b) => {
      switch (sortOption) {
        case 'date-asc':
          return (Number(a.internalDate) || a.id) - (Number(b.internalDate) || b.id);
        case 'sender':
          return a.sender.localeCompare(b.sender);
        case 'unread':
          if (Boolean(a.unread) !== Boolean(b.unread)) return a.unread ? -1 : 1;
          return (Number(b.internalDate) || b.id) - (Number(a.internalDate) || a.id);
        case 'date-desc':
        default:
          return (Number(b.internalDate) || b.id) - (Number(a.internalDate) || a.id);
      }
    });
  }, [visibleMails, quickFilter, sortOption]);

  const allSelected = processedMails.length > 0 && selectedIds.size === processedMails.length;  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(processedMails.map(m => m.id)));
    }
  };

  useEffect(() => {
    if (openCategory && !processedMails.some(m => m.category === openCategory)) {
      setOpenCategory(null);
    }
  }, [openCategory, processedMails]);

  const toggleSelect = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkMarkRead = (unread: boolean) => {
    selectedIds.forEach(id => updateMail(id, { unread }));
    setSelectedIds(new Set());
  };

  const handleBulkArchive = () => {
    if (archiveMail) {
      selectedIds.forEach(id => archiveMail(id));
      setSelectedIds(new Set());
    }
  };

  const handleBulkTrashOrRestore = () => {
    if (folder === 'Corbeille') {
      if (restoreMail) selectedIds.forEach(id => restoreMail(id));
    } else {
      if (removeMail) selectedIds.forEach(id => removeMail(id, 'Messages supprimés'));
    }
    setSelectedIds(new Set());
  };

  const [liveTriageMap, setLiveTriageMap] = useState<
    Record<string, { tag: string; deadline?: string | null }>
  >({});

  useEffect(() => {
    setLiveTriageMap({});
  }, [activeAccountId]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<{
      accountId?: string;
      messageId?: string;
      threadId?: string;
      tag?: string;
      deadline?: string | null;
    }>('email-triaged', (event) => {
      const payload = event.payload;
      if (!payload?.tag) return;
      if (activeAccountId && payload.accountId && payload.accountId !== activeAccountId) return;
      const key = payload.messageId || payload.threadId;
      if (!key) return;
      setLiveTriageMap((prev) => ({
        ...prev,
        [key]: { tag: payload.tag!, deadline: payload.deadline ?? null },
      }));
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [activeAccountId]);




  const previewLimits: Partial<Record<MailCategory, number>> = {
    Urgent: 2,
    Factures: 3,
    Newsletters: 2,
    Dev: 4,
    Personnel: 3,
  };
  const cardOrder: MailCategory[] = ['Urgent', 'Factures', 'Personnel', 'Dev', 'Newsletters'];
  const categoryMailCounts = new Map(visibleCategories.map(category => [category, processedMails.filter(mail => mail.category === category).length]));
  const cardSpans: Partial<Record<MailCategory, 'wide' | 'compact' | 'tall'>> = {
    Urgent: 'wide',
    Factures: 'tall',
    Personnel: 'compact',
    Dev: 'wide',
    Newsletters: 'compact',
  };
  const orderedCategories = [...visibleCategories].sort((left, right) => {
    const leftIndex = cardOrder.indexOf(left);
    const rightIndex = cardOrder.indexOf(right);
    const orderDifference = (leftIndex < 0 ? cardOrder.length : leftIndex) - (rightIndex < 0 ? cardOrder.length : rightIndex);
    if (orderDifference !== 0) return orderDifference;
    return (categoryMailCounts.get(right) ?? 0) - (categoryMailCounts.get(left) ?? 0);
  });

  const displayedCategories = openCategory ? [openCategory] : orderedCategories;
  const renderCategoryCard = (category: MailCategory) => {
    const categoryMails = processedMails.filter(mail => mail.category === category);
    const cardSpan = cardSpans[category] ?? 'compact';
    const previewLimit = previewLimits[category] ?? 3;
    const previewMails = openCategory ? categoryMails : categoryMails.slice(0, previewLimit);
    if (!categoryMails.length) return null;

    return (
      <section key={category} className={`bento-card ${openCategory ? 'bento-card-expanded' : `bento-card-${cardSpan}`} ${!openCategory && !categoryMails.length ? 'bento-card-empty' : ''}`}>
        <header className="bento-card-heading">
          <i style={{ background: categoryColorFor(category) }} />
          <span>{getCategoryName(category)}</span>
          <b>{categoryMails.length}</b>
        </header>
        <div className="bento-card-mails">
          {previewMails.map(mail => (
            <article
              key={mail.id}
              className={`bento-mail ${selectedId === mail.id ? 'bento-mail-selected' : ''} ${mail.unread ? 'unread' : ''}`}
              onContextMenu={e => handleContextMenu(e, mail.id)}
            >
              <button
                className="bento-mail-open"
                onClick={() => {
                  if (folder === 'Brouillons' && onOpenDraft) {
                    onOpenDraft(mail);
                  } else {
                    setSelectedId(mail.id);
                    updateMail(mail.id, { unread: false });
                  }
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
                  <span className="bento-mail-top">
                    <b>{mail.sender}</b>
                    {Boolean(mail.hasAttachments || (mail.attachments && mail.attachments.length > 0)) && (
                      <span
                        className="mail-attachment-indicator"
                        title="Contient une pièce jointe"
                        style={{ display: 'inline-flex', alignItems: 'center', marginLeft: '4px', color: 'var(--theme-muted, #888)' }}
                      >
                        <Icon name="paperclip" size={11} />
                      </span>
                    )}
                    <time>{mail.time}</time>
                  </span>
                  <strong>{mail.subject}</strong>
                  <small>{mail.preview}</small>
                </span>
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
        {!openCategory && categoryMails.length > previewMails.length && (
          <button className="bento-show-all" type="button" onClick={() => setOpenCategory(category)}>
            Voir toute la catégorie <span>{categoryMails.length}</span>
            <Icon name="arrow-right-lg" size={13} />
          </button>
        )}
      </section>
    );
  };

  return (
    <>
      <div className="inbox-toolbar">
        <div className="filter-tabs" aria-label="Filtres de messages" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {visibleMails.length > 0 && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', margin: 0 }}>
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleSelectAll}
                aria-label="Tout sélectionner"
              />
              <small>{selectedIds.size > 0 ? `${selectedIds.size} sélec.` : ''}</small>
            </label>
          )}
          {openCategory ? (
            <button type="button" className="bento-back-button" onClick={() => setOpenCategory(null)}>
              <Icon name="arrow-left-lg" size={13} /> Toutes les catégories
            </button>
          ) : (
            <span className="selected">
              Messages <sup>{quickFilter === 'all' && totalCount && totalCount > processedMails.length ? totalCount : processedMails.length}</sup>
            </span>
          )}
          {selectedIds.size > 0 && (
            <div className="bulk-actions" style={{ display: 'inline-flex', gap: '6px', marginLeft: '8px' }}>
              <button type="button" className="bulk-btn" onClick={() => handleBulkMarkRead(false)} title="Tout marquer comme lu"><Icon name="mail-open" size={14} /></button>
              <button type="button" className="bulk-btn" onClick={() => handleBulkMarkRead(true)} title="Tout marquer comme non lu"><Icon name="mail" size={14} /></button>
              {folder === 'Corbeille' ? (
                <>
                  <button type="button" className="bulk-btn" onClick={handleBulkTrashOrRestore} title="Tout restaurer"><Icon name="arrow-undo-down-left" size={14} /></button>
                  {deletePermanently && (
                    <button type="button" className="bulk-btn" onClick={() => { selectedIds.forEach(id => deletePermanently(id)); setSelectedIds(new Set()); }} title="Tout supprimer définitivement"><Icon name="trash-full" size={14} /></button>
                  )}
                </>
              ) : (
                <>
                  {archiveMail && <button type="button" className="bulk-btn" onClick={handleBulkArchive} title="Tout archiver"><Icon name="archive" size={14} /></button>}
                  {removeMail && <button type="button" className="bulk-btn" onClick={handleBulkTrashOrRestore} title="Tout supprimer"><Icon name="trash-full" size={14} /></button>}
                  {markAsSpam && <button type="button" className="bulk-btn" onClick={() => { selectedIds.forEach(id => markAsSpam(id)); setSelectedIds(new Set()); }} title={folder === 'Spam' ? 'Tout marquer comme non-indésirable' : 'Tout marquer comme spam'}><Icon name="shield" size={14} /></button>}
                </>
              )}
            </div>
          )}
          {folder === 'Corbeille' && emptyTrash && (
            <button type="button" className="empty-trash-btn" onClick={emptyTrash} style={{ marginLeft: 'auto', background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '6px', padding: '3px 8px', fontSize: '12px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <Icon name="trash-full" size={13} /> Vider la corbeille
            </button>
          )}
        </div>
        <div className="inbox-toolbar-actions">
          <div className="quick-filters" style={{ display: 'inline-flex', gap: '4px', marginRight: '8px' }}>
  {(['all', 'unread', 'attachments', 'starred'] as const).map(f => (
    <button
      key={f}
      type="button"
      onClick={() => setQuickFilter(f)}
      style={{
        fontSize: '11px',
        padding: '2px 8px',
        borderRadius: '12px',
        border: '1px solid var(--theme-border, #ddd)',
        background: quickFilter === f ? 'var(--theme-accent, #6366f1)' : 'transparent',
        color: quickFilter === f ? '#fff' : 'inherit',
        cursor: 'pointer',
      }}
    >
      {f === 'all' ? 'Tous' : f === 'unread' ? 'Non lus' : f === 'attachments' ? 'Pièces jointes' : 'Favoris'}
    </button>
  ))}
  <select
    value={sortOption}
    onChange={e => setSortOption(e.target.value as typeof sortOption)}
    style={{ fontSize: '11px', padding: '2px 6px', borderRadius: '4px', border: '1px solid var(--theme-border, #ddd)', background: 'var(--theme-surface, #fff)', color: 'inherit', marginLeft: '4px' }}
  >
    <option value="date-desc">Date (récent)</option>
    <option value="date-asc">Date (ancien)</option>
    <option value="sender">Expéditeur (A-Z)</option>
    <option value="unread">Non lus d’abord</option>
  </select>
</div>
<div className="view-switch" role="group" aria-label="Mode d’affichage">
            <button
              type="button"
              className={mailViewMode === 'bento' ? 'active' : ''}
              aria-label="Vue Bento"
              aria-pressed={mailViewMode === 'bento'}
              title="Vue Bento"
              onClick={() => onViewModeChange('bento')}
            >
              <Icon name="view-grid" size={15} />
            </button>
            <button
              type="button"
              className={mailViewMode === 'list' ? 'active' : ''}
              aria-label="Vue liste"
              aria-pressed={mailViewMode === 'list'}
              title="Vue liste"
              onClick={() => onViewModeChange('list')}
            >
              <Icon name="view-list" size={15} />
            </button>
          </div>
        </div>
      </div>
      {mailViewMode === 'bento' ? (
        <div className="mail-bento-grid">
          {processedMails.length ? (
            displayedCategories.map(renderCategoryCard)
          ) : (
            <div className="empty-list">
              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="mail-open" size={24} />
              </span>
              <b>Tout est à sa place.</b>
              <p>Aucun message ne correspond à cette vue.</p>
              <button onClick={onResetView}>Voir tous les messages</button>
            </div>
          )}
        </div>
      ) : (
        <div className="mail-list">
          {processedMails.length ? (
            processedMails.map(mail => (
              <article
                key={mail.id}
                className={`mail-row ${selectedId === mail.id ? 'mail-selected' : ''} ${mail.unread ? 'unread' : ''}`}
                onClick={() => {
                  if (folder === 'Brouillons' && onOpenDraft) {
                    onOpenDraft(mail);
                  } else {
                    setSelectedId(mail.id);
                    updateMail(mail.id, { unread: false });
                  }
                }}
                onContextMenu={e => handleContextMenu(e, mail.id)}
              >
                <input
                  type="checkbox"
                  checked={selectedIds.has(mail.id)}
                  onClick={event => event.stopPropagation()}
                  onChange={() => toggleSelect(mail.id)}
                  aria-label="Sélectionner le message"
                  style={{ marginRight: '6px', cursor: 'pointer' }}
                />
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
                    {Boolean(mail.hasAttachments || (mail.attachments && mail.attachments.length > 0)) && (
                      <span
                        className="mail-attachment-indicator"
                        title="Contient une pièce jointe"
                        style={{ display: 'inline-flex', alignItems: 'center', marginLeft: '6px', color: 'var(--theme-muted, #888)' }}
                      >
                        <Icon name="paperclip" size={12} />
                      </span>
                    )}
                    <time>{mail.time}</time>
                  </div>
                  <div className="mail-subject">{mail.subject}</div>
                  <div className="mail-preview">{mail.preview}</div>
                  <button
                    type="button"
                    className="category-chip category-chip-interactive"
                    data-category-trigger
                    style={{
                      '--tag-color': categoryColorFor(mail.category),
                      cursor: 'pointer',
                      border: '1px solid color-mix(in srgb, var(--tag-color) 30%, transparent)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      textAlign: 'left',
                      fontFamily: 'inherit',
                    } as React.CSSProperties}
                    title="Cliquer pour changer la catégorie et entraîner Laya IA"
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setCategoryPickerTarget({
                        mail,
                        anchor: { top: rect.bottom + 4, left: Math.max(10, rect.left - 20) },
                      });
                    }}
                  >
                    <span>{getCategoryName(mail.category)}</span>
                    <Icon name="chevron-down" size={9} style={{ opacity: 0.7 }} />
                  </button>
                  {(() => {
                    const live =
                      (mail.messageId ? liveTriageMap[mail.messageId] : undefined) ||
                      (mail.threadId ? liveTriageMap[mail.threadId] : undefined);
                    const tag = live?.tag ?? mail.triageTag;
                    const deadline = live?.deadline ?? mail.deadline;
                    if (!tag && !deadline) return null;
                    const tagLabel = tag
                      ? tag.charAt(0).toUpperCase() + tag.slice(1)
                      : null;
                    const tagColor =
                      tag === 'phishing'
                        ? '#ef4444'
                        : tag === 'urgent'
                          ? '#f97316'
                          : tag === 'newsletter'
                            ? '#8b5cf6'
                            : '#3b82f6';
                    return (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          marginLeft: 6,
                          verticalAlign: 'middle',
                        }}
                      >
                        {tagLabel && (
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 600,
                              padding: '1px 6px',
                              borderRadius: 6,
                              color: tagColor,
                              backgroundColor: `${tagColor}1a`,
                              border: `1px solid ${tagColor}40`,
                            }}
                          >
                            {tagLabel}
                          </span>
                        )}
                        {deadline && (
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 600,
                              padding: '1px 6px',
                              borderRadius: 6,
                              color: '#f97316',
                              backgroundColor: '#f973161a',
                              border: '1px solid #f9731640',
                            }}
                            title={`Échéance détectée : ${deadline}`}
                          >
                            ⏳ {deadline}
                          </span>
                        )}
                      </span>
                    );
                  })()}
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
                <div className="quick-actions" style={{ display: 'inline-flex', gap: '4px', marginLeft: '8px' }}>
                  <button
                    type="button"
                    title={mail.unread ? 'Marquer comme lu' : 'Marquer comme non lu'}
                    onClick={event => {
                      event.stopPropagation();
                      updateMail(mail.id, { unread: !mail.unread });
                    }}
                  >
                    <Icon name={mail.unread ? 'mail-open' : 'mail'} size={14} />
                  </button>
                  {folder === 'Corbeille' ? (
                    <>
                      {restoreMail && (
                        <button type="button" title="Restaurer" onClick={event => { event.stopPropagation(); restoreMail(mail.id); }}>
                          <Icon name="arrow-undo-down-left" size={14} />
                        </button>
                      )}
                      {deletePermanently && (
                        <button type="button" title="Supprimer définitivement" onClick={event => { event.stopPropagation(); deletePermanently(mail.id); }}>
                          <Icon name="trash-full" size={14} />
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {archiveMail && (
                        <button type="button" title="Archiver" onClick={event => { event.stopPropagation(); archiveMail(mail.id); }}>
                          <Icon name="archive" size={14} />
                        </button>
                      )}
                      {removeMail && (
                        <button type="button" title="Supprimer" onClick={event => { event.stopPropagation(); removeMail(mail.id, 'Message supprimé'); }}>
                          <Icon name="trash-full" size={14} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </article>
            ))
          ) : (
            <div className="empty-list">
              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="mail-open" size={24} />
              </span>
              <b>Tout est à sa place.</b>
              <p>Aucun message ne correspond à cette vue.</p>
              <button onClick={onResetView}>Voir tous les messages</button>
            </div>
          )}
          {hasMore && (
            <button className="load-more" onClick={onLoadMore} disabled={loadingMore} style={{ marginTop: '12px' }}>
              {loadingMore ? 'Chargement...' : 'Charger plus'}
            </button>
          )}
        </div>
      )}
      {contextMenu && (() => {
        const ctxMail = processedMails.find(m => m.id === contextMenu.mailId) ?? visibleMails.find(m => m.id === contextMenu.mailId);
        if (!ctxMail) return null;
        const isTrash = folder === 'Corbeille' || ctxMail.status === 'trash' || ctxMail.labelIds?.includes('TRASH');
        const menuLeft = Math.min(contextMenu.x, typeof window !== 'undefined' ? window.innerWidth - 220 : contextMenu.x);
        const menuTop = Math.min(contextMenu.y, typeof window !== 'undefined' ? window.innerHeight - 260 : contextMenu.y);
        return (
          <div className="mail-context-overlay" onClick={closeContextMenu}>
            <div
              className="mail-context-menu"
              role="menu"
              style={{ top: menuTop, left: menuLeft }}
              onClick={e => e.stopPropagation()}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  if (folder === 'Brouillons' && onOpenDraft) {
                    onOpenDraft(ctxMail);
                  } else {
                    setSelectedId(ctxMail.id);
                    updateMail(ctxMail.id, { unread: false });
                  }
                  closeContextMenu();
                }}
              >
                <Icon name="mail-open" size={14} /> {folder === 'Brouillons' ? 'Reprendre le brouillon' : 'Ouvrir'}
              </button>
              {openComposer && folder !== 'Brouillons' && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    openComposer({
                      to: firstEmailAddress(ctxMail.email),
                      subject: `Re: ${ctxMail.subject}`,
                      body: 'Bonjour,\n\n',
                      replyToMessageId: ctxMail.messageId,
                      threadId: ctxMail.threadId,
                    });
                    closeContextMenu();
                  }}
                >
                  <Icon name="arrow-undo-down-left" size={14} /> Répondre
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  updateMail(ctxMail.id, { unread: !ctxMail.unread });
                  closeContextMenu();
                }}
              >
                <Icon name={ctxMail.unread ? 'mail-open' : 'mail'} size={14} /> {ctxMail.unread ? 'Marquer comme lu' : 'Marquer comme non lu'}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  updateMail(ctxMail.id, { starred: !ctxMail.starred });
                  closeContextMenu();
                }}
              >
                <Icon name="star" size={14} /> {ctxMail.starred ? 'Retirer des favoris' : 'Ajouter aux favoris'}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetMail = ctxMail;
                  const anchor = { top: contextMenu.y, left: contextMenu.x };
                  closeContextMenu();
                  setCategoryPickerTarget({
                    mail: targetMail,
                    anchor,
                  });
                }}
              >
                <Icon name="tag" size={14} /> Changer de catégorie (Laya IA)…
              </button>
              {isTrash ? (
                <>
                  {restoreMail && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        restoreMail(ctxMail.id);
                        closeContextMenu();
                      }}
                    >
                      <Icon name="arrow-undo-down-left" size={14} /> Restaurer
                    </button>
                  )}
                  {deletePermanently && (
                    <button
                      type="button"
                      role="menuitem"
                      className="danger"
                      onClick={() => {
                        deletePermanently(ctxMail.id);
                        closeContextMenu();
                      }}
                    >
                      <Icon name="trash-full" size={14} /> Supprimer définitivement
                    </button>
                  )}
                </>
              ) : (
                <>
                  {archiveMail && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        archiveMail(ctxMail.id);
                        closeContextMenu();
                      }}
                    >
                      <Icon name="archive" size={14} /> Archiver
                    </button>
                  )}
                  {markAsSpam && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        markAsSpam(ctxMail.id);
                        closeContextMenu();
                      }}
                    >
                      <Icon name="shield" size={14} /> {folder === 'Spam' ? 'Non indésirable' : 'Signaler comme spam'}
                    </button>
                  )}
                  {removeMail && (
                    <button
                      type="button"
                      role="menuitem"
                      className="danger"
                      onClick={() => {
                        removeMail(ctxMail.id, 'Message déplacé dans la corbeille');
                        closeContextMenu();
                      }}
                    >
                      <Icon name="trash-full" size={14} /> Supprimer
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })()}
      {categoryPickerTarget && (
        <CategoryPickerMenu
          mail={categoryPickerTarget.mail}
          currentCategory={categoryPickerTarget.mail.category}
          anchorPosition={categoryPickerTarget.anchor}
          onCategoryChanged={(newCat) => {
            updateMail(categoryPickerTarget.mail.id, { category: newCat as MailCategory });
            setCategoryPickerTarget(null);
          }}
          onClose={() => setCategoryPickerTarget(null)}
          onNotify={onNotify}
        />
      )}
    </>
  );
}

