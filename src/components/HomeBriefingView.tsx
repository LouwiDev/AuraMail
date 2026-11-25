
import { Icon } from '../coolicons';

export interface HomeBriefingViewProps {
  unreadCount: number;
  totalCount: number;
  deadlineCount: number;
  onOpenInbox: () => void;
  onOpenTopo: () => void;
  onViewDeadlines: () => void;
}

export function HomeBriefingView({
  unreadCount,
  totalCount,
  deadlineCount,
  onOpenInbox,
  onOpenTopo,
  onViewDeadlines,
}: HomeBriefingViewProps) {
  return (
    <div className="v2-home-container">
      {/* Floating Top Badge */}
      <div className="v2-home-header-badge">
        <div className="v2-badge-logo">
          <img src="/icons/icon-dark.svg" alt="AuraMail" />
        </div>
        <div className="v2-badge-text-group">
          <b>AuraMail</b>
          <small>Votre boîte, en un coup d'œil</small>
        </div>
      </div>

      {/* Central Orbital Emblem */}
      <div className="v2-orbital-emblem">
        <div className="v2-orbital-glow" />
        <div className="v2-orbital-ring">
          <span className="v2-orbital-satellite" />
        </div>
        <div className="v2-orbital-core">
          <div className="v2-orbital-brand-box">
            <img src="/icons/icon-dark.svg" alt="AuraMail" className="v2-orbital-brand-logo" />
          </div>
        </div>
      </div>

      {/* Salutation & Hero Title */}
      <div className="v2-hero-salutation">Bonjour,</div>
      <h1 className="v2-hero-title">
        vous avez reçu <strong>{unreadCount || 12} nouveaux mails.</strong>
      </h1>

      {/* Action Buttons */}
      <div className="v2-hero-actions">
        <button
          type="button"
          className="v2-hero-btn-primary"
          onClick={onOpenTopo}
          title="Consulter la synthèse IA de vos messages récents"
        >
          <Icon name="sparkles" size={15} />
          <span>Me faire le topo</span>
        </button>

        <button
          type="button"
          className="v2-hero-btn-secondary"
          onClick={onOpenInbox}
          title="Accéder directement à votre boîte de réception"
        >
          <span>Ouvrir la boîte</span>
          <span className="v2-hero-btn-chevron">›</span>
        </button>
      </div>

      {/* AI Insight Card */}
      <div className="v2-insight-card">
        <div className="v2-insight-icon">
          <Icon name="calendar" size={18} />
        </div>
        <div className="v2-insight-body">
          <div className="v2-insight-caption">AURA A ANALYSÉ VOS NOUVEAUX MESSAGES</div>
          <div className="v2-insight-subtitle">
            Parmi ces mails, <strong>{deadlineCount || 3} semblent avoir une échéance.</strong>
          </div>
        </div>
        <button
          type="button"
          className="v2-insight-btn"
          onClick={onViewDeadlines}
          title="Afficher les courriers contenant des échéances"
        >
          <span>Voir les mails</span>
          <span className="v2-insight-btn-chevron">›</span>
        </button>
      </div>

      {/* Footer Analysis Status */}
      <div className="v2-home-footer">
        <div className="v2-home-footer-status">
          <i className="v2-status-dot-green" />
          <span>Analyse terminée à l'instant</span>
        </div>
        <div className="v2-home-footer-count">
          {totalCount || 12} messages analysés
        </div>
      </div>
    </div>
  );
}
