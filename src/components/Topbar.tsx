// Topbar
import { Icon } from '../coolicons';
import { type ConnectedMailbox } from '../types';

export interface TopbarProps {
  currentMailbox: ConnectedMailbox | undefined;
  activeWorkspace: string;
  displayedViewName: string;
  query: string;
  setQuery: (q: string) => void;
  onInboxClick: () => void;
  onHelpClick: () => void;
  onBellClick: () => void;
  quotaExceeded?: boolean;
  onDismissQuota?: () => void;
}

export function Topbar({
  currentMailbox,
  activeWorkspace,
  displayedViewName,
  query,
  setQuery,
  onInboxClick,
  onHelpClick,
  onBellClick,
  quotaExceeded: _quotaExceeded,
  onDismissQuota: _onDismissQuota,
}: TopbarProps) {
  const providerClass =
    currentMailbox?.provider === 'google'
      ? 'badge-google'
      : currentMailbox?.provider === 'microsoft'
      ? 'badge-microsoft'
      : 'badge-custom';

  const providerLabel = currentMailbox
    ? `${currentMailbox.provider.toUpperCase()} · ${currentMailbox.email}`
    : 'AUCUN COMPTE CONNECTÉ';

  return (
    <>
      <header className="topbar">
        <nav className="breadcrumb" aria-label="Fil d’Ariane">
          <button type="button" className="breadcrumb-link" onClick={onInboxClick}>
            Espace personnel
          </button>
          <i aria-hidden="true">›</i>
          <b aria-current="page">
            {activeWorkspace === 'professional' ? 'Professionnel' : displayedViewName}
          </b>
        </nav>
        <span className={`demo-badge ${providerClass}`} data-tauri-drag-region>
          {providerLabel}
        </span>
        <label className="search-box">
          <span className="search-icon">
            <Icon name="search-magnifying-glass" size={15} />
          </span>
          <input
            placeholder="Rechercher un message…"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
          <kbd>⌘ K</kbd>
        </label>
        <button
          className="icon-button top-bell"
          aria-label="Notifications"
          onClick={onBellClick}
        >
          <Icon name="bell-notification" size={17} />
          <i />
        </button>
        <button className="help-button" onClick={onHelpClick}>
          <Icon name="circle-help" size={15} /> Besoin d’aide ?
        </button>
      </header>

    </>
  );
}
