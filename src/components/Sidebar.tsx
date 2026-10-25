import React from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Icon } from '../coolicons';
import {
  type View,
  type ConnectedMailbox,
  type GmailLabel,
} from '../types';
import { type ThemeMode } from '../theme-palettes';

export interface SidebarProps {
  isDesktopApp: boolean;
  isWindowMaximized: boolean;
  setIsWindowMaximized: (val: boolean) => void;
  themeMode: ThemeMode;
  view: View;
  changeView: (v: View) => void;
  unreadCount: number;
  openComposer: () => void;
  activeWorkspace: string;
  setActiveWorkspace: (w: 'personal' | 'professional' | 'finance' | 'watch') => void;
  folder: string;
  setFolder: (f: string) => void;
  inboxCount: number;
  customFolders: string[];
  gmailLabels: GmailLabel[];
  mailFolders: Record<number, string>;
  mailsCountForFolder: (f: string) => number;
  showNewFolder: boolean;
  setShowNewFolder: React.Dispatch<React.SetStateAction<boolean>>;
  newFolderName: string;
  setNewFolderName: (n: string) => void;
  createFolder: (e: React.FormEvent<HTMLFormElement>) => void;
  onSelectFolder: (name: string) => void;
  currentMailbox: ConnectedMailbox | undefined;
  connectedMailboxes: ConnectedMailbox[];
  selectedMailboxId: string;
  setSelectedMailboxId: (id: string) => void;
  showAccountSwitcher: boolean;
  setShowAccountSwitcher: React.Dispatch<React.SetStateAction<boolean>>;
  notify: (msg: string) => void;
}

export function Sidebar({
  isDesktopApp,
  isWindowMaximized,
  setIsWindowMaximized,
  themeMode,
  view,
  changeView,
  unreadCount,
  openComposer,
  activeWorkspace,
  setActiveWorkspace,
  folder,
  inboxCount,
  customFolders,
  gmailLabels,
  mailsCountForFolder,
  showNewFolder,
  setShowNewFolder,
  newFolderName,
  setNewFolderName,
  createFolder,
  onSelectFolder,
  currentMailbox,
  connectedMailboxes,
  selectedMailboxId,
  setSelectedMailboxId,
  showAccountSwitcher,
  setShowAccountSwitcher,
  notify,
}: SidebarProps) {
  const navItems: { id: View; label: string; icon: string }[] = [
    { id: 'inbox', label: 'Boîte de réception', icon: 'mail-open' },
    { id: 'dashboard', label: 'Vue d’ensemble', icon: 'chart-line' },
    { id: 'swipe', label: 'Nettoyage', icon: 'archive' },
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-window-controls">
        {isDesktopApp ? (
          <div className="mac-window-controls" role="group" aria-label="Commandes de fenêtre">
            <button
              type="button"
              className="mac-control mac-close"
              aria-label="Fermer"
              onClick={() => void getCurrentWindow().close()}
            />
            <button
              type="button"
              className="mac-control mac-minimize"
              aria-label="Réduire"
              onClick={() => void getCurrentWindow().minimize()}
            />
            <button
              type="button"
              className="mac-control mac-zoom"
              aria-label={isWindowMaximized ? 'Restaurer' : 'Agrandir'}
              onClick={() => {
                void getCurrentWindow()
                  .toggleMaximize()
                  .then(() => getCurrentWindow().isMaximized())
                  .then(setIsWindowMaximized);
              }}
            />
          </div>
        ) : (
          <div className="mac-window-controls" role="img" aria-label="Décor de fenêtre">
            <span className="mac-control mac-close" />
            <span className="mac-control mac-minimize" />
            <span className="mac-control mac-zoom" />
          </div>
        )}
      </div>

      <div className="sidebar-brand-row" data-tauri-drag-region>
        <button className="brand" onClick={() => changeView('inbox')} aria-label="AuraMail, accueil">
          <img src={`/icons/icon-${themeMode}.svg`} alt="" />
          <span>
            Aura<span className="brand-light">Mail</span>
            <small>VOTRE COURRIER, EN DOUCEUR</small>
          </span>
        </button>
      </div>

      <button className="compose-button" title="Nouveau message" onClick={openComposer}>
        <Icon name="note-edit" size={17} /> Nouveau message
      </button>

      <div className="side-navigation-scroll">
        <div className="side-caption">ESPACE PERSONNEL</div>
        <nav className="primary-nav">
          {navItems.map(item => (
            <button
              key={item.id}
              title={item.label}
              aria-current={view === item.id ? 'page' : undefined}
              className={`nav-item ${view === item.id ? 'active' : ''}`}
              onClick={() => changeView(item.id)}
            >
              <span className="nav-icon">
                <Icon name={item.icon} size={17} />
              </span>
              {item.label}
              {item.id === 'inbox' && unreadCount > 0 && <span className="nav-count">{unreadCount}</span>}
            </button>
          ))}
        </nav>

        <div className="side-caption folder-caption">
          VOS ESPACES{' '}
          <button aria-label="Ajouter un espace" onClick={() => notify('Création d’espace bientôt disponible')}>
            <Icon name="add-plus" size={16} />
          </button>
        </div>
        <div className="workspace-list">
          <button
            className={`workspace ${activeWorkspace === 'personal' ? 'active-space' : ''}`}
            onClick={() => {
              setActiveWorkspace('personal');
              changeView('inbox');
            }}
          >
            <i className="workspace-dot personal" />
            Personnel <span>{inboxCount}</span>
          </button>
          <button
            className={`workspace ${activeWorkspace === 'professional' ? 'active-space' : ''}`}
            onClick={() => {
              setActiveWorkspace('professional');
              changeView('inbox');
            }}
          >
            <i className="workspace-dot pro" />
            Professionnel <span>Non connecté</span>
          </button>
          <button
            className={`workspace ${activeWorkspace === 'finance' ? 'active-space' : ''}`}
            onClick={() => {
              setActiveWorkspace('finance');
              changeView('inbox');
            }}
          >
            <i className="workspace-dot finance" />
            Finance
          </button>
          <button
            className={`workspace ${activeWorkspace === 'watch' ? 'active-space' : ''}`}
            onClick={() => {
              setActiveWorkspace('watch');
              changeView('inbox');
            }}
          >
            <i className="workspace-dot watch" />
            Veille
          </button>
        </div>

        <div className="side-caption folders-caption">
          BOÎTES AUX LETTRES{' '}
          <button
            aria-label="Créer un dossier"
            title="Créer un dossier"
            onClick={() => setShowNewFolder(v => !v)}
          >
            <Icon name="add-plus" size={15} />
          </button>
        </div>
        {showNewFolder && (
          <form className="new-folder-form" onSubmit={createFolder}>
            <input
              aria-label="Nom du dossier"
              autoFocus
              placeholder="Nom du dossier"
              value={newFolderName}
              onChange={event => setNewFolderName(event.target.value)}
            />
            <button type="submit" aria-label="Valider">
              <Icon name="check" size={14} />
            </button>
          </form>
        )}
        <div className="folder-list">
          {[
            ['Tout le courrier', 'mail'],
            ['Non lus', 'eye-off'],
            ['Favoris', 'star'],
            ['Archivés', 'archive'],
            ['Envoyés', 'paper-plane'],
            ['Corbeille', 'trash-full'],
            ...[
              ...customFolders,
              ...gmailLabels.filter(l => l.labelType === 'user' && !customFolders.includes(l.name)).map(l => l.name),
            ].map(name => [name, 'folder']),
          ].map(([name, icon]) => (
            <button
              key={name}
              className={`folder-item ${folder === name && view === 'inbox' ? 'folder-active' : ''}`}
              onClick={() => onSelectFolder(name)}
            >
              <span>
                <Icon name={icon} size={15} />
              </span>
              {name}
              {name === 'Non lus' && unreadCount > 0 && <b>{unreadCount}</b>}
              {customFolders.includes(name) || gmailLabels.some(l => l.name === name) ? (
                <small>{mailsCountForFolder(name)}</small>
              ) : null}
            </button>
          ))}
        </div>
      </div>

      <div className="sidebar-bottom">
        <div
          className="profile"
          onClick={() => setShowAccountSwitcher(v => !v)}
          style={{ cursor: 'pointer' }}
          title="Cliquez pour changer de compte"
        >
          <span className="profile-avatar">
            {currentMailbox?.displayName?.slice(0, 2).toUpperCase() ?? 'AL'}
          </span>
          <span className="profile-info">
            <b>{currentMailbox?.displayName ?? 'Votre compte'}</b>
            <small>{currentMailbox?.email ?? 'Profil local'}</small>
          </span>
          <span className="profile-local">
            <Icon name="computer" size={12} /> {currentMailbox?.provider?.toUpperCase() ?? 'LOCAL'}
          </span>
        </div>

        {showAccountSwitcher && connectedMailboxes.length > 1 && (
          <div className="account-switcher-dropdown">
            <div className="account-switcher-title">Changer de compte</div>
            {connectedMailboxes.map(mb => (
              <button
                key={mb.id}
                type="button"
                className={`account-switch-item ${mb.id === selectedMailboxId ? 'active' : ''}`}
                onClick={() => {
                  setSelectedMailboxId(mb.id);
                  setShowAccountSwitcher(false);
                  notify(`Compte actif : ${mb.email}`);
                }}
              >
                <b>{mb.displayName}</b>
                <small>
                  {mb.email} ({mb.provider})
                </small>
              </button>
            ))}
          </div>
        )}

        <button
          className={`nav-item settings-nav ${view === 'settings' ? 'active' : ''}`}
          title="Paramètres"
          aria-current={view === 'settings' ? 'page' : undefined}
          onClick={() => changeView('settings')}
        >
          <span className="nav-icon">
            <Icon name="settings" size={17} />
          </span>
          Paramètres
        </button>
      </div>
    </aside>
  );
}
