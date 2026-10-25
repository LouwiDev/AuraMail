import React, { useState, useRef } from 'react';
import { Icon } from '../coolicons';
import {
  type Mail,
  categoryColors,
  categoryNames,
} from '../types';

export function SwipeView({
  swipeMail,
  inboxMails,
  swipeAction,
  onNotify,
}: {
  swipeMail: Mail | null | undefined;
  inboxMails: Mail[];
  swipeAction: (action: 'archive' | 'delete' | 'later', tag?: string) => void;
  onNotify?: (msg: string) => void;
}) {
  const [filter, setFilter] = useState<'Tous' | 'Newsletters' | 'Notifications' | 'Promotions'>('Tous');
  const [showQuickTags, setShowQuickTags] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string>('Urgent');
  const [exitAnimation, setExitAnimation] = useState<'delete' | 'archive' | 'later' | null>(null);

  const [dragState, setDragState] = useState<{
    active: boolean;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    pointerId: number | null;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0,
    pointerId: null,
  });

  const cardRef = useRef<HTMLElement | null>(null);
  const exitTimerRef = useRef<number | null>(null);

  const filteredMails = inboxMails.filter(m => {
    if (filter === 'Newsletters') return m.category === 'Newsletters';
    if (filter === 'Notifications') return m.category === 'Dev';
    if (filter === 'Promotions') return m.category === 'Factures';
    return true;
  });

  const currentCard = filteredMails.find(m => m.id === swipeMail?.id) ?? filteredMails[0] ?? swipeMail;
  const currentIndex = currentCard ? filteredMails.findIndex(m => m.id === currentCard.id) : -1;
  const nextCardOne = currentIndex >= 0 && currentIndex + 1 < filteredMails.length ? filteredMails[currentIndex + 1] : null;
  const nextCardTwo = currentIndex >= 0 && currentIndex + 2 < filteredMails.length ? filteredMails[currentIndex + 2] : null;
  const unreadCount = inboxMails.filter(m => m.unread).length;
  const totalCount = inboxMails.length;
  const readCount = totalCount - unreadCount;
  const zeroPercent = totalCount > 0 ? Math.round((readCount / totalCount) * 100) : 100;

  const dx = dragState.active ? dragState.currentX - dragState.startX : 0;
  const dy = dragState.active ? dragState.currentY - dragState.startY : 0;
  const rotation = Math.max(-12, Math.min(12, (dx / 90) * 12));

  const isLeftActive = dx < -45 || exitAnimation === 'delete';
  const isRightActive = dx > 45 || exitAnimation === 'archive';
  const isTopActive = dy < -40 || exitAnimation === 'later';

  const triggerExit = (action: 'archive' | 'delete' | 'later', tag?: string) => {
    if (exitAnimation) return;
    setExitAnimation(action);
    setDragState(prev => ({ ...prev, active: false }));
    setShowQuickTags(false);
    if (exitTimerRef.current) window.clearTimeout(exitTimerRef.current);
    exitTimerRef.current = window.setTimeout(() => {
      swipeAction(action, tag);
      setExitAnimation(null);
    }, 500);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (exitAnimation || !currentCard) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    setDragState({
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      currentX: e.clientX,
      currentY: e.clientY,
      pointerId: e.pointerId,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragState.active || e.pointerId !== dragState.pointerId) return;
    setDragState(prev => ({
      ...prev,
      currentX: e.clientX,
      currentY: e.clientY,
    }));
    if (e.clientY - dragState.startY < -60) {
      setShowQuickTags(true);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragState.active || e.pointerId !== dragState.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    const finalDx = e.clientX - dragState.startX;
    const finalDy = e.clientY - dragState.startY;

    if (finalDx < -90) {
      triggerExit('delete');
    } else if (finalDx > 90) {
      triggerExit('archive');
    } else if (finalDy < -75) {
      setShowQuickTags(true);
      triggerExit('later', selectedTag);
    } else {
      setDragState(prev => ({ ...prev, active: false }));
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLElement>) => {
    if (dragState.active && e.pointerId === dragState.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
      setDragState(prev => ({ ...prev, active: false }));
    }
  };

  const handleTagSelect = (tag: string) => {
    setSelectedTag(tag);
    onNotify?.(`Reclassé en #${tag}`);
    triggerExit('later', tag);
  };
  const getCardStyle = (): React.CSSProperties => {
    if (exitAnimation) return {};
    if (dragState.active) {
      let boxShadow = 'var(--shadow, 0 14px 38px rgba(0,0,0,0.15))';
      let borderColor = 'var(--theme-border, #dce2eb)';
      if (dx < -30) {
        borderColor = '#ef4444';
        boxShadow = '0 0 0 5px #ef444420, 0 18px 45px #ef444433';
      } else if (dx > 30) {
        borderColor = '#10b981';
        boxShadow = '0 0 0 5px #10b98120, 0 18px 45px #10b98133';
      } else if (dy < -30) {
        borderColor = '#f59e0b';
        boxShadow = '0 0 0 5px #f59e0b24, 0 18px 45px #f59e0b30';
      }
      return {
        transform: `translate(${dx}px, ${dy}px) rotate(${rotation}deg)`,
        transition: 'none',
        cursor: 'grabbing',
        borderColor,
        boxShadow,
      };
    }
    return {
      transform: 'translate(0px, 0px) rotate(0deg)',
      transition: 'transform 0.45s cubic-bezier(0.2, 0.78, 0.22, 1), box-shadow 0.3s ease, border-color 0.3s ease',
      cursor: 'grab',
    };
  };

  const getStampText = () => {
    if (dx < -45 || exitAnimation === 'delete') return '🗑️ SUPPRIMÉ • CORBEILLE';
    if (dx > 45 || exitAnimation === 'archive') return '📥 ARCHIVÉ • LU ✓';
    if (dy < -40 || exitAnimation === 'later') return `🏷️ RECLASSÉ → #${selectedTag.toUpperCase()}`;
    return '';
  };

  const stampText = getStampText();
  const stampOpacity = exitAnimation ? 1 : Math.min(1, Math.max(Math.abs(dx) / 90, Math.abs(dy) / 75));

  return (
    <section className="content-page swipe-page">
      <div className="eyebrow">UN PETIT GESTE À LA FOIS</div>
      <h1>Faisons un peu de place. 🌱</h1>
      <p className="page-subtitle">Un message, une décision, et l’esprit un peu plus léger.</p>

      <div className="zero-progress" role="progressbar" aria-valuenow={zeroPercent} aria-valuemin={0} aria-valuemax={100} aria-live="polite">
        <div className="progress-icon"><Icon name="check" size={17} /></div>
        <div>
          <b>+{zeroPercent}% Inbox Zero • {unreadCount} courriel{unreadCount > 1 ? 's' : ''} restant{unreadCount > 1 ? 's' : ''}</b>
          <small>Ta boîte respire à {zeroPercent}% — {readCount} traité{readCount > 1 ? 's' : ''} sur {totalCount || 1}</small>
        </div>
        <div className="progress-bar">
          <span style={{ width: `${zeroPercent}%` }} />
        </div>
      </div>

      <div className="swipe-filters" role="tablist" aria-label="Filtres de tri">
        {(['Tous', 'Newsletters', 'Notifications', 'Promotions'] as const).map(f => (
          <button
            key={f}
            role="tab"
            aria-selected={filter === f}
            className={filter === f ? 'active' : ''}
            onClick={() => setFilter(f)}
          >
            {f}
          </button>
        ))}
      </div>

      <div className="swipe-stage">
        {showQuickTags && (
          <div className="swipe-quick-tags" role="toolbar" aria-label="Tags rapides">
            {['Urgent', 'Factures', 'Dev', 'Personnel', 'Newsletters'].map(tag => (
              <button
                key={tag}
                type="button"
                className={selectedTag === tag ? 'active' : ''}
                onClick={() => handleTagSelect(tag)}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}

        <div className={`swipe-cue cue-left ${isLeftActive ? 'cue-active' : ''}`} aria-hidden="true">
          <span><Icon name="trash-full" size={18} /></span>
          <b>SUPPRIMER</b>
          <small>Touche A ou ←</small>
        </div>

        {!showQuickTags && (
          <div className={`swipe-cue cue-top ${isTopActive ? 'cue-active' : ''}`} aria-hidden="true">
            <span>🏷️</span>
            <b>RECLASSER</b>
            <small>Touche S ou ↑</small>
          </div>
        )}

        <div className={`swipe-cue cue-right ${isRightActive ? 'cue-active' : ''}`} aria-hidden="true">
          <span><Icon name="archive" size={18} /></span>
          <b>ARCHIVER</b>
          <small>Touche D ou →</small>
        </div>        {nextCardTwo && (
          <article className="swipe-card swipe-card-back swipe-card-back-two" aria-hidden="true">
            <div className="swipe-card-top">
              <span className="category-chip" style={{ opacity: 0.6 }}>{categoryNames[nextCardTwo.category] || 'Courrier'}</span>
              <span>{nextCardTwo.time}</span>
            </div>
            <span className="swipe-avatar" style={{ background: nextCardTwo.color, opacity: 0.6 }}>{nextCardTwo.initials}</span>
            <h2>{nextCardTwo.sender}</h2>
            <span className="swipe-email">{nextCardTwo.email}</span>
            <h3>{nextCardTwo.subject}</h3>
          </article>
        )}

        {nextCardOne && (
          <article className="swipe-card swipe-card-back swipe-card-back-one" aria-hidden="true">
            <div className="swipe-card-top">
              <span className="category-chip" style={{ '--tag-color': categoryColors[nextCardOne.category] } as React.CSSProperties}>
                {categoryNames[nextCardOne.category]}
              </span>
              <span>{nextCardOne.time}</span>
            </div>
            <span className="swipe-avatar" style={{ background: nextCardOne.color }}>{nextCardOne.initials}</span>
            <h2>{nextCardOne.sender}</h2>
            <span className="swipe-email">{nextCardOne.email}</span>
            <h3>{nextCardOne.subject}</h3>
            <p>{nextCardOne.preview}</p>
          </article>
        )}

        {currentCard ? (
          <article
            ref={cardRef}
            className={`swipe-card ${exitAnimation ? `swipe-card-${exitAnimation}` : ''}`}
            style={getCardStyle()}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            role="region"
            aria-label={`Courriel de ${currentCard.sender}`}
          >
            {stampText && (
              <div
                className="swipe-stamp"
                style={{
                  opacity: stampOpacity,
                  color: isLeftActive ? '#ef4444' : isRightActive ? '#10b981' : '#f59e0b',
                  transform: `translate(-50%, -50%) rotate(${rotation > 0 ? 8 : -8}deg) scale(${0.75 + stampOpacity * 0.25})`,
                }}
              >
                {stampText}
              </div>
            )}
            <div className="swipe-card-top">
              <span className="category-chip" style={{ '--tag-color': categoryColors[currentCard.category] } as React.CSSProperties}>
                {categoryNames[currentCard.category]}
              </span>
              <span>{currentCard.time}</span>
            </div>
            <span className="swipe-avatar" style={{ background: currentCard.color }}>{currentCard.initials}</span>
            <h2>{currentCard.sender}</h2>
            <span className="swipe-email">{currentCard.email}</span>
            <h3>{currentCard.subject}</h3>
            <p>{currentCard.preview}</p>

          </article>
        ) : (
          <div className="swipe-card swipe-empty" role="status">
            <span><Icon name="sun" size={28} /></span>
            <h2>Tout est à sa place. 🌱</h2>
            <p>La boîte peut attendre le prochain courrier. Bravo pour ce moment de clarté !</p>
          </div>
        )}
      </div>

      <div className="swipe-controls" role="group" aria-label="Actions de tri">
        <button
          type="button"
          className="swipe-delete"
          aria-label="Supprimer (Touche A ou Flèche gauche)"
          onClick={() => triggerExit('delete')}
          disabled={!currentCard || Boolean(exitAnimation)}
        >
          <Icon name="trash-full" size={19} />
        </button>
        <button
          type="button"
          className="swipe-later"
          aria-label="Reclasser (Touche S ou Flèche haut)"
          onClick={() => setShowQuickTags(prev => !prev)}
          disabled={!currentCard || Boolean(exitAnimation)}
        >
          <Icon name="arrow-undo-down-left" size={19} />
        </button>
        <button
          type="button"
          className="swipe-archive"
          aria-label="Archiver (Touche D ou Flèche droite)"
          onClick={() => triggerExit('archive')}
          disabled={!currentCard || Boolean(exitAnimation)}
        >
          <Icon name="archive" size={19} />
        </button>
      </div>

      <div className="keyboard-hints" aria-label="Raccourcis clavier">
        <span><kbd>A</kbd> ou <kbd>←</kbd> Supprimer</span>
        <span><kbd>K</kbd> ou <kbd>S</kbd> ou <kbd>↑</kbd> Reclasser</span>
        <span><kbd>D</kbd> ou <kbd>→</kbd> Archiver</span>
        <span><kbd>⌘ Z</kbd> Annuler</span>
      </div>
    </section>
  );
}
