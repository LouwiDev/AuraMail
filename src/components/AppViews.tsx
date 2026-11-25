import React from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AiSettingsTab, CategoriesRulesTab } from './AiSettingsPanel';
import { ErrorBoundary } from './ErrorBoundary';
import { Icon } from '../coolicons';
import {
  type Mail,
  type ConnectedMailbox,
  type SyncSettings,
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
          <h1>Ça circule bien, {userName}.</h1>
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
export { CopilotView } from './CopilotView';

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
  onNotify,
  onSignatureChange,
  syncSettings,
  onUpdateSyncSettings,
  lastSyncTime,
  onResetAllTags,
}: {
  onNotify?: (msg: string) => void;
  onSignatureChange?: (accountId: string, signature: string) => void;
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
  syncSettings?: SyncSettings;
  onUpdateSyncSettings?: (patch: Partial<SyncSettings>) => void;
  lastSyncTime?: string;
  onResetAllTags?: (accountId?: string) => Promise<void> | void;
}) {
  const [exportFolder, setExportFolder] = React.useState('Boîte de réception');
  const [exporting, setExporting] = React.useState(false);

  const handleExportMbox = async () => {
    setExporting(true);
    try {
      const mboxContent = await invoke<string>('gmail_export_folder_mbox', {
        accountId: selectedMailboxId || '',
        folder: exportFolder,
      });
      if (!mboxContent || !mboxContent.trim()) {
        onNotify?.('Aucun courriel à exporter pour ce dossier.');
        setExporting(false);
        return;
      }
      const blob = new Blob([mboxContent], { type: 'application/mbox;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `auramail-${exportFolder.replace(/\s+/g, '_')}-${new Date().toISOString().slice(0, 10)}.mbox`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify?.(`Archive MBOX de « ${exportFolder} » téléchargée avec succès !`);
    } catch (e) {
      console.error(e);
      onNotify?.('Erreur lors de l’export MBOX');
    } finally {
      setExporting(false);
    }
  };

  const handleTestNotification = () => {
    if ('Notification' in window) {
      if (Notification.permission === 'granted') {
        new Notification('AuraMail · Test de notification', {
          body: 'Les notifications de bureau sont parfaitement actives et configurées !',
        });
        onNotify?.('Notification envoyée avec succès');
      } else {
        Notification.requestPermission().then(permission => {
          if (permission === 'granted') {
            new Notification('AuraMail · Test de notification', {
              body: 'Autorisation accordée ! Vous recevrez des alertes pour vos nouveaux courriels.',
            });
            onNotify?.('Permission accordée et notification envoyée !');
          } else {
            onNotify?.('Notifications bloquées par le navigateur ou le système.');
          }
        });
      }
    } else {
      onNotify?.('L’API Notification n’est pas disponible sur ce système.');
    }
  };

  return (
    <section className="content-page settings-page">
      <div className="eyebrow">RÉGLAGES</div>
      <h1>Paramètres de votre espace</h1>
      <div className="settings-layout">
        <nav className="settings-nav-list" aria-label="Sections des paramètres">
          {[
            'Comptes',
            'Synchronisation & Notifications',
            'Sauvegardes & Export',
            'Apparence',
            'AuraMate & IA',
            'Catégories & Règles',
          ].map(item => (
            <button
              key={item}
              type="button"
              aria-current={settingsTab === item ? 'page' : undefined}
              className={settingsTab === item ? 'active' : ''}
              onClick={() => setSettingsTab(item)}
            >
              {item}
            </button>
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
                <div key={mb.id} className="provider-card mailbox-account-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
                    <span className={`provider-brand-mark ${mb.provider === 'google' ? 'google-mark' : mb.provider === 'microsoft' ? 'microsoft-mark' : 'custom-mark'}`}>
                      {mb.provider === 'google' ? 'G' : mb.provider === 'microsoft' ? 'MS' : 'IMAP'}
                    </span>
                    <div style={{ flex: 1, marginLeft: 8 }}>
                      <b>{mb.displayName}</b>
                      <p>{mb.email}</p>
                      <small>{mb.provider.toUpperCase()} · {mb.id === selectedMailboxId ? 'Compte actif' : 'Disponible'}</small>
                    </div>
                    <button type="button" className="provider-more" onClick={() => onRemoveMailbox(mb)} title="Retirer ce compte">
                      <Icon name="trash-full" size={15} />
                    </button>
                  </div>
                  <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--theme-border, #eee)' }}>
                    <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>Signature du compte :</label>
                    <textarea
                      defaultValue={mb.signature || ''}
                      placeholder="Cordialement,\nVotre Nom"
                      id={`sig-${mb.id}`}
                      rows={3}
                      style={{ width: '100%', fontSize: 13, padding: 6, borderRadius: 6, border: '1px solid var(--theme-border, #ccc)', boxSizing: 'border-box' }}
                    />
                    <button
                      type="button"
                      className="save-draft-button"
                      style={{ marginTop: 6, fontSize: 12, padding: '4px 10px' }}
                      onClick={async () => {
                        const val = (document.getElementById(`sig-${mb.id}`) as HTMLTextAreaElement)?.value ?? '';
                        try {
                          await invoke('update_account_signature', { accountId: mb.id, signature: val });
                          onSignatureChange?.(mb.id, val);
                          onNotify?.('Signature enregistrée avec succès.');
                        } catch (e) {
                          onNotify?.('Erreur lors de l’enregistrement de la signature.');
                        }
                      }}
                    >
                      Enregistrer la signature
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : settingsTab === 'Synchronisation & Notifications' ? (
            <div className="setting-detail-card">
              <h3>Synchronisation automatique & Notifications</h3>
              <p className="detail-copy">Configurez la relève en arrière-plan et le comportement des alertes de votre bureau.</p>

              <div style={{ display: 'grid', gap: 16, marginTop: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', border: '1px solid var(--theme-border, #ececf2)', borderRadius: 10, background: 'var(--theme-surface, #fff)' }}>
                  <div>
                    <b style={{ fontSize: 13, display: 'block' }}>Intervalle de relève automatique</b>
                    <small style={{ color: 'var(--theme-muted, #9394a5)', fontSize: 11 }}>Fréquence de vérification des nouveaux messages IMAP en arrière-plan.</small>
                  </div>
                  <select
                    value={syncSettings?.syncIntervalMinutes ?? 5}
                    onChange={e => onUpdateSyncSettings?.({ syncIntervalMinutes: Number(e.target.value) })}
                    style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid var(--theme-border, #ccc)', background: 'var(--theme-surface, #fff)', color: 'inherit', fontSize: 12 }}
                  >
                    <option value={0}>Désactivé (Manuel uniquement)</option>
                    <option value={2}>Toutes les 2 minutes</option>
                    <option value={5}>Toutes les 5 minutes (Recommandé)</option>
                    <option value={10}>Toutes les 10 minutes</option>
                    <option value={15}>Toutes les 15 minutes</option>
                    <option value={30}>Toutes les 30 minutes</option>
                  </select>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', border: '1px solid var(--theme-border, #ececf2)', borderRadius: 10, background: 'var(--theme-surface, #fff)' }}>
                  <div>
                    <b style={{ fontSize: 13, display: 'block' }}>Notifications système (Desktop)</b>
                    <small style={{ color: 'var(--theme-muted, #9394a5)', fontSize: 11 }}>Afficher une bannière native sur votre écran lors de l’arrivée de nouveaux messages.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={syncSettings?.notificationsEnabled ?? true}
                    onChange={e => onUpdateSyncSettings?.({ notificationsEnabled: e.target.checked })}
                    style={{ width: 18, height: 18, accentColor: 'var(--accent, #7161df)', cursor: 'pointer' }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', border: '1px solid var(--theme-border, #ececf2)', borderRadius: 10, background: 'var(--theme-surface, #fff)' }}>
                  <div>
                    <b style={{ fontSize: 13, display: 'block' }}>Filtrer : Uniquement les messages urgents / prioritaires</b>
                    <small style={{ color: 'var(--theme-muted, #9394a5)', fontSize: 11 }}>Ne déclencher d’alerte visuelle que si l’IA ou vos règles classent le message en Urgent.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={syncSettings?.notifyOnlyUrgent ?? false}
                    onChange={e => onUpdateSyncSettings?.({ notifyOnlyUrgent: e.target.checked })}
                    style={{ width: 18, height: 18, accentColor: 'var(--accent, #7161df)', cursor: 'pointer' }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', border: '1px solid var(--theme-border, #ececf2)', borderRadius: 10, background: 'var(--theme-surface, #fff)' }}>
                  <div>
                    <b style={{ fontSize: 13, display: 'block' }}>Signal sonore d’arrivée</b>
                    <small style={{ color: 'var(--theme-muted, #9394a5)', fontSize: 11 }}>Émettre un signal sonore subtil à la réception d'un nouveau courriel.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={syncSettings?.notificationSound ?? true}
                    onChange={e => onUpdateSyncSettings?.({ notificationSound: e.target.checked })}
                    style={{ width: 18, height: 18, accentColor: 'var(--accent, #7161df)', cursor: 'pointer' }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderRadius: 10, background: 'var(--accent-soft, #f0edff)' }}>
                  <div>
                    <b style={{ fontSize: 12, color: 'var(--accent, #7161df)' }}>
                      Dernière synchronisation : {lastSyncTime || 'Effectuée récemment'}
                    </b>
                  </div>
                  <button
                    type="button"
                    className="save-draft-button"
                    style={{ fontSize: 11, padding: '6px 12px', background: '#fff' }}
                    onClick={handleTestNotification}
                  >
                    Tester la notification de bureau
                  </button>
                </div>
              </div>
            </div>
          ) : settingsTab === 'Sauvegardes & Export' ? (
            <div className="setting-detail-card">
              <h3>Sauvegardes & Export des Données</h3>
              <p className="detail-copy">Exportez vos courriels et contacts dans des formats standards ouverts (MBOX, vCard).</p>

              <div style={{ display: 'grid', gap: 16, marginTop: 16 }}>
                <div style={{ padding: '16px', border: '1px solid var(--theme-border, #ececf2)', borderRadius: 10, background: 'var(--theme-surface, #fff)' }}>
                  <b style={{ fontSize: 13, display: 'block', marginBottom: 4 }}>Export de courriels au format MBOX</b>
                  <p style={{ fontSize: 11, color: 'var(--theme-muted, #9394a5)', margin: '0 0 12px' }}>
                    Le format MBOX (RFC 4155) est compatible avec Mozilla Thunderbird, Apple Mail, Outlook et les outils d’archivage légal.
                  </p>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                    <select
                      value={exportFolder}
                      onChange={e => setExportFolder(e.target.value)}
                      style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid var(--theme-border, #ccc)', background: 'var(--theme-surface, #fff)', color: 'inherit', fontSize: 12 }}
                    >
                      <option value="Boîte de réception">Boîte de réception</option>
                      <option value="Tout le courrier">Tout le courrier</option>
                      <option value="Envoyés">Messages envoyés</option>
                      <option value="Archivés">Archivés</option>
                      <option value="Corbeille">Corbeille</option>
                    </select>
                    <button
                      type="button"
                      disabled={exporting}
                      className="settings-primary-action"
                      style={{ background: 'var(--accent, #7161df)', color: '#fff', border: 0, padding: '7px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}
                      onClick={handleExportMbox}
                    >
                      {exporting ? 'Génération…' : 'Télécharger l’archive (.mbox)'}
                    </button>
                  </div>
                </div>

                <div style={{ padding: '16px', border: '1px solid var(--theme-border, #ececf2)', borderRadius: 10, background: 'var(--theme-surface, #fff)' }}>
                  <b style={{ fontSize: 13, display: 'block', marginBottom: 4 }}>Carnet d’adresses vCard (.vcf)</b>
                  <p style={{ fontSize: 11, color: 'var(--theme-muted, #9394a5)', margin: '0 0 12px' }}>
                    Téléchargez l’intégralité de vos contacts dans un fichier standard vCard 3.0 importable sur smartphone, Google Contacts ou iCloud.
                  </p>
                  <button
                    type="button"
                    className="save-draft-button"
                    style={{ fontSize: 11, padding: '6px 14px' }}
                    onClick={async () => {
                      try {
                        const vcard = await invoke<string>('gmail_export_vcard', { accountId: selectedMailboxId || null });
                        const blob = new Blob([vcard], { type: 'text/vcard;charset=utf-8;' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `contacts-${new Date().toISOString().slice(0, 10)}.vcf`;
                        a.click();
                        URL.revokeObjectURL(url);
                        onNotify?.('Carnet d’adresses exporté (.vcf)');
                      } catch {
                        onNotify?.('Erreur lors de l’export');
                      }
                    }}
                  >
                    Exporter tous les contacts (.vcf)
                  </button>
                </div>
              </div>
            </div>
          ) : settingsTab === 'AuraMate & IA' ? (
            <AiSettingsTab />
          ) : settingsTab === 'Catégories & Règles' ? (
            <ErrorBoundary fallbackTitle="Erreur dans l'onglet Catégories & Règles">
              <CategoriesRulesTab
                onNotify={onNotify}
                onResetAllTags={onResetAllTags}
                selectedAccountId={selectedMailboxId}
              />
            </ErrorBoundary>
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
