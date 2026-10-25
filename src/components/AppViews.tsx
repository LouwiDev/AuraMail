import React from 'react';
import { Icon } from '../coolicons';
import {
  type Mail,
  type ConnectedMailbox,
} from '../types';
import { ThemePicker } from '../theme';
import {
  type ThemeMode,
  type ThemePalette,
  type ThemePalettes,
  defaultThemePalettes,
} from '../theme-palettes';

export function DashboardView({
  inboxMails,
  unreadCount,
  priorityMails,
  invoices,
  responseMails,
  userName,
}: {
  inboxMails: Mail[];
  unreadCount: number;
  priorityMails: Mail[];
  invoices: Mail[];
  responseMails: Mail[];
  userName: string;
}) {
  return (
    <section className="content-page dashboard-page">
      <div className="eyebrow">VOTRE ESPACE, EN UN REGARD</div>
      <div className="dashboard-heading">
        <div>
          <h1>Ça circule bien, {userName}. 🌿</h1>
          <p className="page-subtitle">Votre courrier est trié. Voici ce qui mérite un peu d’attention.</p>
        </div>
      </div>
      <div className="metric-grid">
        <div className="metric-card metric-main">
          <span className="metric-icon purple-icon"><Icon name="chart-line" size={16} /></span>
          <span className="metric-label">CONVERSATIONS</span>
          <b>{inboxMails.length}</b>
          <small>{unreadCount} non lue{unreadCount === 1 ? '' : 's'}</small>
        </div>
        <div className="metric-card">
          <span className="metric-icon red-icon"><Icon name="heart-01" size={16} /></span>
          <span className="metric-label">À VOIR BIENTÔT</span>
          <b>{priorityMails.length}</b>
          <small>Messages classés urgents</small>
        </div>
        <div className="metric-card">
          <span className="metric-icon green-icon"><Icon name="credit-card-01" size={16} /></span>
          <span className="metric-label">FACTURES & FINANCES</span>
          <b>{invoices.length}</b>
          <small>Courriers de dépenses</small>
        </div>
        <div className="metric-card">
          <span className="metric-icon blue-icon"><Icon name="chat-circle" size={16} /></span>
          <span className="metric-label">PERSONNEL</span>
          <b>{responseMails.length}</b>
          <small>Messages de proches</small>
        </div>
      </div>
    </section>
  );
}

export { SwipeView } from './SwipeView';

export function CopilotView({
  ollamaModel,
  ollamaAvailable,
  chatMessages,
  chatInput,
  setChatInput,
  chatLoading,
  onSendChat,
}: {
  ollamaModel: string;
  ollamaAvailable: boolean;
  chatMessages: { role: 'user' | 'assistant'; text: string }[];
  chatInput: string;
  setChatInput: (val: string) => void;
  chatLoading: boolean;
  onSendChat: () => void;
}) {
  return (
    <section className="content-page copilot-page">
      <div className="copilot-title">
        <div>
          <div className="eyebrow">VOTRE PETIT COUP DE MAIN</div>
          <h1>On cherche ensemble ? <Icon name="sun" size={20} /></h1>
          <p className="page-subtitle">Vos messages restent ici. Promis, ils ne partent nulle part.</p>
        </div>
        <div className="local-status">
          <i /> <span><b>Aura local</b><small>{ollamaAvailable ? `${ollamaModel}` : 'HORS LIGNE'}</small></span>
        </div>
      </div>
      <div className="copilot-split">
        <section className="chat-pane">
          <div className="chat-messages">
            {chatMessages.map((m, idx) => (
              <div key={idx} className={`chat-message ${m.role}`}>
                <small>{m.role === 'user' ? 'Vous' : 'Aura'}</small>
                <p>{m.text}</p>
              </div>
            ))}
          </div>
          <form className="chat-form" onSubmit={e => { e.preventDefault(); onSendChat(); }}>
            <input value={chatInput} onChange={e => setChatInput(e.target.value)} placeholder="Posez-moi une question..." />
            <button type="submit" disabled={!chatInput.trim() || chatLoading}><Icon name="arrow-up-lg" size={15} /></button>
          </form>
        </section>
      </div>
    </section>
  );
}

export function SettingsView({
  settingsTab,
  setSettingsTab,
  connectedMailboxes,
  selectedMailboxId,
  onAddAccount,
  onRemoveMailbox,
  themeMode,
  setThemeMode,
  themePalette,
  setThemePalettes,
}: {
  settingsTab: string;
  setSettingsTab: (t: string) => void;
  connectedMailboxes: ConnectedMailbox[];
  selectedMailboxId: string;
  onAddAccount: () => void;
  onRemoveMailbox: (mb: ConnectedMailbox) => void;
  themeMode: ThemeMode;
  setThemeMode: (m: ThemeMode) => void;
  themePalette: ThemePalette;
  setThemePalettes: React.Dispatch<React.SetStateAction<ThemePalettes>>;
}) {
  return (
    <section className="content-page settings-page">
      <div className="eyebrow">RÉGLAGES</div>
      <h1>Paramètres de votre espace</h1>
      <div className="settings-layout">
        <nav className="settings-nav-list">
          {['Comptes', 'Apparence'].map(item => (
            <button key={item} className={settingsTab === item ? 'active' : ''} onClick={() => setSettingsTab(item)}>{item}</button>
          ))}
        </nav>
        <div className="settings-content">
          {settingsTab === 'Comptes' ? (
            <div className="setting-detail-card">
              <div className="mailbox-settings-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <div>
                  <h3>Vos boîtes mail</h3>
                  <p className="detail-copy">Gérez vos comptes Google, Microsoft et IMAP.</p>
                </div>
                <button className="onboarding-primary compact-primary" onClick={onAddAccount}>
                  ＋ Ajouter une boîte
                </button>
              </div>
              {connectedMailboxes.map(mb => (
                <div key={mb.id} className="provider-card mailbox-account-card">
                  <span className={`provider-brand-mark ${mb.provider === 'google' ? 'google-mark' : mb.provider === 'microsoft' ? 'microsoft-mark' : 'custom-mark'}`}>
                    {mb.provider === 'google' ? 'G' : mb.provider === 'microsoft' ? 'MS' : 'IMAP'}
                  </span>
                  <div>
                    <b>{mb.displayName}</b>
                    <p>{mb.email}</p>
                    <small>{mb.provider.toUpperCase()} · {mb.id === selectedMailboxId ? 'Compte actif' : 'Disponible'}</small>
                  </div>
                  <button type="button" className="provider-more" onClick={() => onRemoveMailbox(mb)} title="Retirer ce compte">
                    <Icon name="trash-full" size={15} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="setting-detail-card">
              <h3>Apparence et Thèmes</h3>
              <ThemePicker
                mode={themeMode}
                palette={themePalette}
                onModeChange={setThemeMode}
                onColorChange={(color, value) => {
                  setThemePalettes(current => ({
                    ...current,
                    [themeMode]: { ...current[themeMode], [color]: value },
                  }));
                }}
                onReset={() => {
                  setThemePalettes(current => ({
                    ...current,
                    [themeMode]: { ...defaultThemePalettes[themeMode] },
                  }));
                }}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
