import React, { useState } from 'react';
import { Icon } from '../coolicons';
import {
  type View,
  type ConnectedMailbox,
  type GmailLabel,
} from '../types';
import { type ThemeMode } from '../theme-palettes';

export interface SidebarProps {
  themeMode: ThemeMode;
  view: View;
  changeView: (v: View) => void;
  unreadCount: number;
  openComposer: () => void;
  activeWorkspace?: string;
  setActiveWorkspace?: (w: 'personal' | 'professional' | 'finance' | 'watch') => void;
  folder: string;
  setFolder: (f: string) => void;
  inboxCount: number;
  workspaceCounts?: {
    personal: number;
    professional: number;
    finance: number;
    watch: number;
  };
  customFolders: string[];
  gmailLabels: GmailLabel[];
  imapFolders: GmailLabel[];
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
  onRenameFolder?: (oldName: string, newName: string) => void;
  onDeleteFolder?: (name: string) => void;
  deadlinesCount?: number;
  triageCount?: number;
  snoozedCount?: number;
}

export function Sidebar({
  themeMode: _themeMode,
  view,
  changeView,
  unreadCount,
  openComposer,
  activeWorkspace: _activeWorkspace,
  setActiveWorkspace: _setActiveWorkspace,
  folder,
  inboxCount: _inboxCount,
  workspaceCounts: _workspaceCounts,
  customFolders,
  gmailLabels: _gmailLabels,
  imapFolders,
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
  onRenameFolder,
  onDeleteFolder,
  deadlinesCount = 3,
  triageCount = 5,
  snoozedCount = 3,
}: SidebarProps) {
  const [folderContextMenu, setFolderContextMenu] = useState<{ name: string; isUserFolder: boolean; x: number; y: number } | null>(null);
  const [renamingFolder, setRenamingFolder] = useState<{ oldName: string; newName: string } | null>(null);

  const builtInFolders = new Set([
    'boîte de réception', 'tout le courrier', 'non lus', 'favoris', 'archivés', 'envoyés', 'messages envoyés',
    'éléments envoyés', 'corbeille', 'éléments supprimés', 'brouillons', 'brouillon', 'courrier indésirable',
    'indésirables', 'inbox', 'sent', 'sent items', 'sent messages', 'trash', 'deleted items', 'deleted messages',
    'all mail', 'archive', 'archives', 'drafts', 'draft', 'junk', 'spam', 'starred', 'suivis', 'important',
  ]);

  const isInternalFolder = (name: string) => {
    const lower = name.toLocaleLowerCase('fr');
    return (
      builtInFolders.has(lower) ||
      lower.startsWith('[gmail]') ||
      lower.startsWith('[google mail]') ||
      lower.startsWith('__auramail_archive__:')
    );
  };

  const visibleImapFolders = imapFolders.filter(
    item => item.labelType !== 'system' && !isInternalFolder(item.name)
  );
  const visibleCustomFolders = customFolders.filter(
    name => !isInternalFolder(name) && !visibleImapFolders.some(item => item.name.toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'))
  );
  const userFolderSet = new Set([
    ...visibleImapFolders.map(item => item.name),
    ...visibleCustomFolders,
  ]);

  // 10 V2 navigation items from design_tokens_v2.json and figma_make_thumbnail.png
  const navItems: { id: View; label: string; icon: string; folderTarget?: string; count?: number }[] = [
    { id: 'home', label: 'Accueil', icon: 'home' },
    { id: 'inbox', label: 'Boîte de réception', icon: 'inbox', folderTarget: 'Boîte de réception', count: unreadCount > 0 ? unreadCount : 12 },
    { id: 'deadlines', label: 'Échéances', icon: 'flag', count: deadlinesCount || 3 },
    { id: 'calendar', label: 'Calendrier', icon: 'calendar' },
    { id: 'swipe', label: 'Triage IA', icon: 'sparkles', count: triageCount || 5 },
    { id: 'starred', label: 'Favoris', icon: 'star', folderTarget: 'Favoris' },
    { id: 'snoozed', label: 'En attente', icon: 'clock', count: snoozedCount || 3 },
    { id: 'sent', label: 'Envoyés', icon: 'paper-plane', folderTarget: 'Envoyés' },
    { id: 'drafts', label: 'Brouillons', icon: 'note-edit', folderTarget: 'Brouillons', count: mailsCountForFolder('Brouillons') || 2 },
    { id: 'trash', label: 'Corbeille', icon: 'trash-full', folderTarget: 'Corbeille' },
  ];

  const referenceTags = [
    { id: 'aura-studio', label: 'Aura Studio', color: '#6366F1', count: 8 },
    { id: 'personnel', label: 'Personnel', color: '#F59E0B', count: 4 },
    { id: 'newsletters', label: 'Newsletters', color: '#10B981', count: 14 },
  ];

  const isNavActive = (item: typeof navItems[0]) => {
    if (item.folderTarget) {
      return (view === 'inbox' || view === item.id) && folder.toLowerCase() === item.folderTarget.toLowerCase();
    }
    return view === item.id;
  };

  const handleNavClick = (item: typeof navItems[0]) => {
    if (item.folderTarget) {
      onSelectFolder(item.folderTarget);
      changeView('inbox');
    } else {
      changeView(item.id);
    }
  };

  const userName = currentMailbox?.displayName || 'Aucun compte';
  const userEmail = currentMailbox?.email || 'Connectez une boîte mail';

  return (
    <aside className="sidebar">
      {/* V2 Profile Header */}
      <div className="sidebar-v2-profile-wrapper">
        <button
          type="button"
          className="sidebar-v2-profile"
          onClick={() => setShowAccountSwitcher(v => !v)}
          aria-label="Changer de compte"
          title="Cliquez pour changer de compte"
        >
          <div className="sidebar-v2-avatar">
            <img src="/icons/icon-dark.svg" alt="" className="sidebar-v2-avatar-img" />
          </div>
          <div className="sidebar-v2-user-info">
            <b title={userName}>{userName}</b>
            <small title={userEmail}>{userEmail}</small>
          </div>
          <span className="sidebar-v2-chevron">
            <Icon name="chevron-down" size={14} />
          </span>
        </button>

        {showAccountSwitcher && (
          <div className="account-switcher-dropdown sidebar-v2-account-dropdown" role="menu" aria-label="Changer de compte">
            <div className="account-switcher-title">Changer de compte</div>
            <button
              type="button"
              className={`account-switch-item ${selectedMailboxId === 'ALL_ACCOUNTS' ? 'active' : ''}`}
              role="menuitem"
              onClick={() => {
                setSelectedMailboxId('ALL_ACCOUNTS');
                setShowAccountSwitcher(false);
                notify('Boîte unifiée sélectionnée');
              }}
            >
              <b>Toutes les boîtes (Unifié)</b>
              <small>Tous les comptes combinés</small>
            </button>
            {connectedMailboxes.map(mb => (
              <button
                key={mb.id}
                type="button"
                className={`account-switch-item ${mb.id === selectedMailboxId ? 'active' : ''}`}
                role="menuitem"
                onClick={() => {
                  setSelectedMailboxId(mb.id);
                  setShowAccountSwitcher(false);
                  notify(`Compte actif : ${mb.email}`);
                }}
              >
                <b>{mb.displayName}</b>
                <small>{mb.email} ({mb.provider})</small>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* V2 Compose Button ⌘ N */}
      <button
        type="button"
        className="sidebar-v2-compose"
        title="Nouveau message (⌘ N)"
        onClick={openComposer}
      >
        <div className="sidebar-v2-compose-left">
          <Icon name="pencil" size={15} />
          <span>Nouveau message</span>
        </div>
        <kbd className="sidebar-v2-shortcut">⌘ N</kbd>
      </button>

      {/* V2 Scrollable Navigation and Folders */}
      <div className="side-navigation-scroll">
        <nav className="sidebar-v2-nav" aria-label="Navigation principale">
          {navItems.map(item => {
            const active = isNavActive(item);
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                className={`sidebar-v2-item ${active ? 'active' : ''}`}
                onClick={() => handleNavClick(item)}
              >
                <span className="sidebar-v2-item-icon">
                  <Icon name={item.icon} size={16} />
                </span>
                <span className="sidebar-v2-item-label">{item.label}</span>
                {item.count !== undefined && item.count > 0 && (
                  <span className="sidebar-v2-badge">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* V2 TAGS Section */}
        <div className="sidebar-v2-tags-section">
          <div className="sidebar-v2-section-header">
            <span>TAGS</span>
            <button
              type="button"
              className="sidebar-v2-tag-action-btn"
              aria-label="Créer ou gérer les tags"
              title="Créer un dossier ou gérer les tags"
              onClick={() => setShowNewFolder(v => !v)}
            >
              <Icon name="settings" size={13} />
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

          <div className="sidebar-v2-tags-list">
            {referenceTags.map(tag => (
              <button
                key={tag.id}
                type="button"
                className={`sidebar-v2-tag-item ${folder.toLowerCase() === tag.label.toLowerCase() ? 'active' : ''}`}
                onClick={() => {
                  onSelectFolder(tag.label);
                  changeView('inbox');
                }}
              >
                <span
                  className="sidebar-v2-tag-square"
                  style={{ backgroundColor: tag.color }}
                />
                <span className="sidebar-v2-tag-label">{tag.label}</span>
                <span className="sidebar-v2-tag-count">{tag.count}</span>
              </button>
            ))}

            {[...userFolderSet].map(name => {
              const count = mailsCountForFolder(name);
              return (
                <button
                  key={name}
                  type="button"
                  className={`sidebar-v2-tag-item ${folder === name ? 'active' : ''}`}
                  onClick={() => {
                    onSelectFolder(name);
                    changeView('inbox');
                  }}
                  onContextMenu={e => {
                    e.preventDefault();
                    setFolderContextMenu({ name, isUserFolder: true, x: e.clientX, y: e.clientY });
                  }}
                >
                  <span
                    className="sidebar-v2-tag-square"
                    style={{ backgroundColor: '#64748B' }}
                  />
                  <span className="sidebar-v2-tag-label" title={name}>{name}</span>
                  {count > 0 && <span className="sidebar-v2-tag-count">{count}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* V2 Sidebar Bottom: Storage & Actions */}
      <div className="sidebar-v2-bottom">
        <div className="sidebar-v2-storage">
          <div className="sidebar-v2-storage-header">
            <span>Stockage</span>
            <small>3,2 Go / 15 Go</small>
          </div>
          <div className="sidebar-v2-storage-track">
            <div className="sidebar-v2-storage-bar" style={{ width: '21.3%' }} />
          </div>
        </div>

        <div className="sidebar-v2-footer-actions">
          <button
            type="button"
            className={`sidebar-v2-footer-btn ${view === 'settings' ? 'active' : ''}`}
            onClick={() => changeView('settings')}
          >
            <Icon name="settings" size={16} />
            <span>Paramètres</span>
          </button>
          <button
            type="button"
            className={`sidebar-v2-footer-btn ${view === 'contacts' ? 'active' : ''}`}
            onClick={() => changeView('contacts')}
          >
            <Icon name="user" size={16} />
            <span>Contacts</span>
          </button>
        </div>
      </div>

      {/* Context Menu for folders */}
      {folderContextMenu && (
        <>
          <div
            className="mail-context-overlay"
            onClick={() => setFolderContextMenu(null)}
            onContextMenu={e => {
              e.preventDefault();
              setFolderContextMenu(null);
            }}
          />
          <div
            className="mail-context-menu"
            style={{
              position: 'fixed',
              left: Math.min(folderContextMenu.x, window.innerWidth - 220),
              top: Math.min(folderContextMenu.y, window.innerHeight - 200),
              zIndex: 1000,
            }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSelectFolder(folderContextMenu.name);
                setFolderContextMenu(null);
              }}
            >
              <Icon name="folder" size={14} /> Ouvrir « {folderContextMenu.name} »
            </button>
            {folderContextMenu.isUserFolder && onRenameFolder && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setRenamingFolder({ oldName: folderContextMenu.name, newName: folderContextMenu.name });
                  setFolderContextMenu(null);
                }}
              >
                <Icon name="edit" size={14} /> Renommer le dossier…
              </button>
            )}
            {folderContextMenu.isUserFolder && onDeleteFolder && (
              <button
                type="button"
                role="menuitem"
                className="danger"
                onClick={() => {
                  const toDel = folderContextMenu.name;
                  setFolderContextMenu(null);
                  if (window.confirm(`Supprimer le dossier « ${toDel} » et son contenu ?`)) {
                    onDeleteFolder(toDel);
                  }
                }}
              >
                <Icon name="trash-full" size={14} /> Supprimer le dossier
              </button>
            )}
          </div>
        </>
      )}

      {renamingFolder && (
        <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget) setRenamingFolder(null); }}>
          <div className="add-account-modal" style={{ width: 360, padding: 20 }}>
            <h3 style={{ margin: '0 0 12px 0', fontSize: 16 }}>Renommer le dossier</h3>
            <input
              autoFocus
              type="text"
              value={renamingFolder.newName}
              onChange={e => setRenamingFolder({ ...renamingFolder, newName: e.target.value })}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  const n = renamingFolder.newName.trim();
                  if (n && n !== renamingFolder.oldName) onRenameFolder?.(renamingFolder.oldName, n);
                  setRenamingFolder(null);
                } else if (e.key === 'Escape') {
                  setRenamingFolder(null);
                }
              }}
              style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--theme-border, #ccc)', marginBottom: 12, boxSizing: 'border-box' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={() => setRenamingFolder(null)} style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid var(--theme-border, #ccc)', background: 'transparent', cursor: 'pointer' }}>Annuler</button>
              <button
                type="button"
                onClick={() => {
                  const n = renamingFolder.newName.trim();
                  if (n && n !== renamingFolder.oldName) onRenameFolder?.(renamingFolder.oldName, n);
                  setRenamingFolder(null);
                }}
                style={{ padding: '6px 14px', borderRadius: 6, background: 'var(--primary, #635BFF)', color: '#fff', border: 0, cursor: 'pointer', fontWeight: 600 }}
              >
                Enregistrer
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
