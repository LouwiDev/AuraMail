import React, { useState } from 'react';
import { Icon } from '../coolicons';
import {
  type ConnectedMailbox,
  type MailboxDraft,
  type MailProvider,
} from '../types';
import { MAIL_PRESETS, type MailPreset } from '../presets';
import { type ThemeMode } from '../theme-palettes';

export interface OnboardingViewProps {
  themeMode: ThemeMode;
  onboardingStep: 'welcome' | 'provider' | 'custom';
  setOnboardingStep: (step: 'welcome' | 'provider' | 'custom') => void;
  connectedMailboxes: ConnectedMailbox[];
  mailboxDraft: MailboxDraft;
  setMailboxDraft: React.Dispatch<React.SetStateAction<MailboxDraft>>;
  selectedPresetId: string;
  isDesktopApp: boolean;
  handlePresetSelect: (presetId: string) => void;
  handleEmailChange: (email: string) => void;
  saveCustomMailbox: (e: React.FormEvent<HTMLFormElement>) => void;
  finishOnboarding: () => void;
  authBusy?: boolean;
  authReady?: boolean;
  authError?: string;
  setAuthError?: (error: string) => void;
  chooseProvider?: (provider: MailProvider) => void;
  onStartOAuth?: (provider: 'google' | 'microsoft') => void;
}

export function OnboardingView({
  themeMode,
  onboardingStep: _onboardingStep,
  setOnboardingStep: _setOnboardingStep,
  connectedMailboxes,
  mailboxDraft,
  setMailboxDraft,
  selectedPresetId,
  isDesktopApp,
  handlePresetSelect,
  handleEmailChange,
  saveCustomMailbox,
  finishOnboarding,
  authBusy: _authBusy,
  authReady: _authReady,
  authError,
  setAuthError,
  chooseProvider: _chooseProvider,
  onStartOAuth,
}: OnboardingViewProps) {
  const [submitting, setSubmitting] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const currentPreset = MAIL_PRESETS.find(p => p.id === selectedPresetId) ?? MAIL_PRESETS[0];
  const isAppPasswordRequired = ['gmail', 'icloud', 'outlook'].includes(selectedPresetId);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!isDesktopApp) {
      setAuthError?.('La connexion à une boîte mail est disponible dans l’application de bureau AuraMail. Cette version web sert uniquement à prévisualiser l’interface.');
      return;
    }
    setSubmitting(true);
    try {
      await saveCustomMailbox(e);
    } finally {
      setSubmitting(false);
    }
  };

  const renderPresetIcon = (id: string) => {
    switch (id) {
      case 'gmail':
        return <span>G</span>;
      case 'outlook':
        return <span>MS</span>;
      case 'icloud':
        return <Icon name="cloud" size={16} />;
      case 'yahoo':
        return <span>Y!</span>;
      case 'proton':
        return <Icon name="shield" size={16} />;
      case 'custom':
        return <Icon name="settings" size={16} />;
      default:
        return <Icon name="mail" size={16} />;
    }
  };

  return (
    <section className="onboarding-page" aria-labelledby="onboarding-title">
      <div className="onboarding-topbar">
        <button
          className="brand"
          onClick={() => {
            if (connectedMailboxes.length) finishOnboarding();
          }}
          aria-label="AuraMail accueil"
        >
          <img src={`/icons/icon-${themeMode}.svg`} alt="" />
          <span>Aura<span className="brand-light">Mail</span><small>VOTRE COURRIER, EN DOUCEUR</small></span>
        </button>
        <span className="onboarding-private">
          <Icon name="lock" size={14} /> Vos identifiants restent 100% sur votre appareil
        </span>
      </div>

      <div className="onboarding-content custom-setup" style={{ maxWidth: 680, margin: '0 auto', textAlign: 'left' }}>
        <span className="onboarding-eyebrow">CONNEXION DIRECTE & PRIVÉE</span>
        <h1 id="onboarding-title" style={{ fontSize: 24, marginBottom: 6 }}>
          Ajoutez votre boîte mail
        </h1>
        <p style={{ color: 'var(--theme-muted, #6b7280)', fontSize: 13, margin: '0 0 18px', lineHeight: 1.5 }}>
          Sélectionnez votre messagerie ou saisissez directement votre adresse e-mail. Vos serveurs sont configurés automatiquement.
        </p>

        <div className="provider-selection-grid" role="group" aria-label="Choix du fournisseur">
          {MAIL_PRESETS.map((p: MailPreset) => {
            const isSelected = selectedPresetId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                className={`provider-card-btn ${isSelected ? 'active' : ''}`}
                onClick={() => handlePresetSelect(p.id)}
              >
                <span className="provider-card-icon">{renderPresetIcon(p.id)}</span>
                <b>{p.name.split(' (')[0].split(' / ')[0]}</b>
                <small>{p.provider === 'google' ? 'Gmail' : p.provider === 'microsoft' ? 'Outlook' : 'IMAP'}</small>
              </button>
            );
          })}
        </div>

        {(selectedPresetId === 'gmail' || selectedPresetId === 'outlook') && onStartOAuth && (
          <div style={{
            background: 'var(--theme-raised, #f8fafc)',
            border: '1px solid var(--accent, #9c5149)',
            borderRadius: 12,
            padding: '16px 20px',
            marginBottom: '16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            flexWrap: 'wrap',
          }}>
            <div style={{ flex: '1 1 240px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <Icon name="lock" size={16} style={{ color: 'var(--accent, #9c5149)' }} />
                <b style={{ fontSize: 14 }}>Connexion rapide dans le navigateur (XOAUTH2)</b>
              </div>
              <p style={{ fontSize: 12, color: 'var(--theme-text-muted, #64748b)', margin: 0, lineHeight: 1.4 }}>
                Authentification directe comme dans Thunderbird. Aucun mot de passe d’application requis.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                setOauthLoading(true);
                try {
                  await onStartOAuth(selectedPresetId === 'gmail' ? 'google' : 'microsoft');
                } finally {
                  setOauthLoading(false);
                }
              }}
              disabled={oauthLoading}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 18px',
                borderRadius: 8,
                background: 'var(--accent, #9c5149)',
                color: '#ffffff',
                border: 'none',
                fontWeight: 600,
                fontSize: 13,
                cursor: oauthLoading ? 'wait' : 'pointer',
                flexShrink: 0,
              }}
            >
              <Icon name="zap" size={15} />
              {oauthLoading ? 'Attente d’autorisation…' : `Connexion 1-clic ${selectedPresetId === 'gmail' ? 'Google' : 'Microsoft'}`}
            </button>
          </div>
        )}

        <form className="mailbox-setup-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, fontWeight: 600 }}>
              Adresse e-mail
              <input
                required
                type="email"
                value={mailboxDraft.email}
                onChange={e => { handleEmailChange(e.target.value); setAuthError && setAuthError(''); }}
                placeholder="vous@exemple.fr"
                style={{ height: 38, padding: '0 10px', borderRadius: 8, border: '1px solid var(--theme-border, #d1d5db)', fontSize: 12 }}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, fontWeight: 600 }}>
              Nom affiché
              <input
                value={mailboxDraft.displayName}
                onChange={e => setMailboxDraft(c => ({ ...c, displayName: e.target.value }))}
                placeholder="Votre nom ou pseudo"
                style={{ height: 38, padding: '0 10px', borderRadius: 8, border: '1px solid var(--theme-border, #d1d5db)', fontSize: 12 }}
              />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, fontWeight: 600 }}>
            <span>
              {isAppPasswordRequired ? 'Mot de passe d’application (16 caractères)' : 'Mot de passe'}
              {isAppPasswordRequired && (
                <span style={{ marginLeft: 8, fontWeight: 500, color: 'var(--accent, #7161df)', fontSize: 10 }}>
                  Requis par {currentPreset.name.split(' ')[0]}
                </span>
              )}
            </span>
            <input
              required
              type="password"
              autoComplete="current-password"
              value={mailboxDraft.password || ''}
              onChange={e => { setMailboxDraft(c => ({ ...c, password: e.target.value })); setAuthError && setAuthError(''); }}
              placeholder={isAppPasswordRequired ? 'xxxx xxxx xxxx xxxx' : '••••••••••••'}
              style={{ height: 38, padding: '0 10px', borderRadius: 8, border: '1px solid var(--theme-border, #d1d5db)', fontSize: 12, letterSpacing: isAppPasswordRequired ? 1 : 0 }}
            />
          </label>

          {currentPreset.appPasswordHelp && (
            <div className="app-password-help-box">
              <Icon name="lock" size={16} />
              <div>
                <b>Mot de passe d'application nécessaire :</b>
                <p style={{ margin: '3px 0 0' }}>{currentPreset.appPasswordHelp}</p>
                {currentPreset.appPasswordUrl && (
                  <a href={currentPreset.appPasswordUrl} target="_blank" rel="noopener noreferrer">
                    Générer mon mot de passe d'application {currentPreset.name.split(' ')[0]} ↗
                  </a>
                )}
              </div>
            </div>
          )}

          <details className="advanced-settings-accordion" open={selectedPresetId === 'custom'}>
            <summary>Paramètres serveur avancés (pré-configurés)</summary>
            <div className="advanced-settings-content">
              <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
                Hôte IMAP
                <input
                  required
                  value={mailboxDraft.imapHost}
                  onChange={e => setMailboxDraft(c => ({ ...c, imapHost: e.target.value }))}
                  placeholder="imap.exemple.fr"
                  style={{ height: 32, padding: '0 8px', borderRadius: 6, border: '1px solid var(--theme-border, #d1d5db)', fontSize: 11 }}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
                Port IMAP
                <input
                  required
                  type="number"
                  value={mailboxDraft.imapPort}
                  onChange={e => setMailboxDraft(c => ({ ...c, imapPort: e.target.value }))}
                  style={{ height: 32, padding: '0 8px', borderRadius: 6, border: '1px solid var(--theme-border, #d1d5db)', fontSize: 11 }}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
                Hôte SMTP
                <input
                  required
                  value={mailboxDraft.smtpHost}
                  onChange={e => setMailboxDraft(c => ({ ...c, smtpHost: e.target.value }))}
                  placeholder="smtp.exemple.fr"
                  style={{ height: 32, padding: '0 8px', borderRadius: 6, border: '1px solid var(--theme-border, #d1d5db)', fontSize: 11 }}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
                Port SMTP
                <input
                  required
                  type="number"
                  value={mailboxDraft.smtpPort}
                  onChange={e => setMailboxDraft(c => ({ ...c, smtpPort: e.target.value }))}
                  style={{ height: 32, padding: '0 8px', borderRadius: 6, border: '1px solid var(--theme-border, #d1d5db)', fontSize: 11 }}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
                Identifiant
                <input
                  required
                  value={mailboxDraft.username}
                  onChange={e => setMailboxDraft(c => ({ ...c, username: e.target.value }))}
                  placeholder="Nom d'utilisateur"
                  style={{ height: 32, padding: '0 8px', borderRadius: 6, border: '1px solid var(--theme-border, #d1d5db)', fontSize: 11 }}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10 }}>
                Chiffrement
                <select
                  className="onboarding-native-select"
                  value={mailboxDraft.security}
                  onChange={e => setMailboxDraft(c => ({ ...c, security: e.target.value as 'ssl' | 'starttls' }))}
                  style={{ height: 32, padding: '0 8px', borderRadius: 6, border: '1px solid var(--theme-border, #d1d5db)', fontSize: 11 }}
                >
                  <option value="ssl">SSL / TLS (défaut)</option>
                  <option value="starttls">STARTTLS</option>
                </select>
              </label>
            </div>
          </details>

          {authError && (
            <div className="google-auth-error" role="alert">
              <Icon name="close" size={15} />
              <span>{authError}</span>
            </div>
          )}
          <button
            type="submit"
            className="onboarding-primary"
            disabled={submitting || !mailboxDraft.email.trim() || !mailboxDraft.password?.trim()}
            style={{ height: 42, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontSize: 13, fontWeight: 700, borderRadius: 10 }}
          >
            {submitting ? 'Connexion à votre messagerie…' : 'Connecter cette boîte mail'}
            <Icon name="arrow-right-lg" size={16} />
          </button>
        </form>
      </div>

      <div className="onboarding-footer">
        <span>Messagerie souveraine • Vos courriels restent sur votre appareil.</span>
        {connectedMailboxes.length > 0 && (
          <button onClick={finishOnboarding} style={{ textDecoration: 'underline', background: 'none', border: 0, color: 'var(--accent, #7161df)', cursor: 'pointer', fontWeight: 600 }}>
            Accéder directement à ma boîte →
          </button>
        )}
      </div>
    </section>
  );
}
