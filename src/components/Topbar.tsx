import React, { useRef } from 'react';
import { Icon } from '../coolicons';
import { type ConnectedMailbox } from '../types';

export interface TopbarProps {
  currentMailbox?: ConnectedMailbox;
  activeWorkspace?: string;
  displayedViewName?: string;
  query: string;
  setQuery: (q: string) => void;
  onInboxClick?: () => void;
  onHelpClick?: () => void;
  onBellClick?: () => void;
  quotaExceeded?: boolean;
  onDismissQuota?: () => void;
  smartSearchActive?: boolean;
  onToggleSmartSearch?: () => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
}

export function Topbar({
  query,
  setQuery,
  smartSearchActive = true,
  onToggleSmartSearch,
  searchInputRef,
}: TopbarProps) {
  const localInputRef = useRef<HTMLInputElement>(null);
  const inputRef = searchInputRef || localInputRef;

  return (
    <header className="v2-topbar" data-tauri-drag-region>
      {/* V2 Wide Search Input with ⌘ K */}
      <label className="v2-topbar-search">
        <span className="v2-search-icon">
          <Icon name="search-magnifying-glass" size={15} />
        </span>
        <input
          ref={inputRef as React.RefObject<HTMLInputElement>}
          type="text"
          placeholder="Rechercher dans vos messages"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <span className="v2-search-filter-icon" title="Filtres de recherche">
          <Icon name="settings" size={14} />
        </span>
        <kbd className="v2-search-kbd">⌘ K</kbd>
      </label>

      {/* V2 Aura IA Interactive Toggle Pill */}
      <div className="v2-topbar-right">
        <div
          className={`v2-topbar-ai-pill ${smartSearchActive ? 'active' : ''}`}
          onClick={onToggleSmartSearch}
          role="button"
          tabIndex={0}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onToggleSmartSearch?.();
            }
          }}
          title={smartSearchActive ? "Aura IA activé — cliquer pour désactiver" : "Aura IA désactivé — cliquer pour activer"}
        >
          <span className="v2-ai-sparkle">
            <Icon name="sparkles" size={14} />
          </span>
          <span className="v2-ai-label">Aura IA</span>
          <div className={`v2-switch ${smartSearchActive ? 'active' : ''}`}>
            <span className="v2-switch-thumb" />
          </div>
        </div>
      </div>
    </header>
  );
}
