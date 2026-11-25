import React, { useState, useEffect, type FormEvent } from 'react';
import { type ConnectedMailbox, type SyncSettings } from '../types';
import '../styles/figma-settings.css';
const auraMailDark = '/icons/icon-dark.svg';
import appleLogo from '/brands/apple.svg';
import claudeLogo from '/brands/claude.svg';
import figmaLogo from '/brands/figma.svg';
import googleCalendarLogo from '/brands/googlecalendar.svg';
import linearLogo from '/brands/linear.svg';
import notionLogo from '/brands/notion.svg';
import openAILogo from '/brands/openai.svg';
import vercelLogo from '/brands/vercel.svg';

export type AIProvider = 'claude' | 'openai' | 'local' | 'auramate';
export type BrandName =
  | 'notion'
  | 'figma'
  | 'linear'
  | 'vercel'
  | 'claude'
  | 'openai'
  | 'apple'
  | 'google-calendar';

export type IconName =
  | 'archive'
  | 'arrowLeft'
  | 'at'
  | 'bolt'
  | 'calendar'
  | 'check'
  | 'chevronDown'
  | 'clock'
  | 'close'
  | 'compose'
  | 'flag'
  | 'inbox'
  | 'home'
  | 'mail'
  | 'menu'
  | 'more'
  | 'paperclip'
  | 'reply'
  | 'search'
  | 'send'
  | 'settings'
  | 'sparkles'
  | 'star'
  | 'trash'
  | 'users';

const paths: Record<IconName, React.ReactNode> = {
  archive: (
    <>
      <rect x="3" y="4" width="18" height="5" rx="1" />
      <path d="M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M9 13h6" />
    </>
  ),
  arrowLeft: (
    <>
      <path d="m15 18-6-6 6-6" />
    </>
  ),
  at: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.3 7" />
    </>
  ),
  bolt: (
    <>
      <path d="m13 2-9 12h8l-1 8 9-12h-8z" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </>
  ),
  check: (
    <>
      <path d="m5 12 4 4L19 6" />
    </>
  ),
  chevronDown: (
    <>
      <path d="m6 9 6 6 6-6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>
  ),
  compose: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z" />
    </>
  ),
  flag: (
    <>
      <path d="M5 21V4" />
      <path d="M5 5h11l-2 4 2 4H5" />
    </>
  ),
  inbox: (
    <>
      <path d="M4 4h16l2 11v5H2v-5z" />
      <path d="M2 15h5l2 3h6l2-3h5" />
    </>
  ),
  home: (
    <>
      <path d="m3 11 9-8 9 8" />
      <path d="M5 10v10h14V10M9 20v-6h6v6" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  menu: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  paperclip: (
    <>
      <path d="m20.5 11.5-8.9 8.9a6 6 0 0 1-8.5-8.5l9.4-9.4a4 4 0 0 1 5.7 5.7l-9.5 9.4a2 2 0 0 1-2.8-2.8l8.8-8.8" />
    </>
  ),
  reply: (
    <>
      <path d="m9 17-5-5 5-5" />
      <path d="M4 12h10a6 6 0 0 1 6 6v1" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
  send: (
    <>
      <path d="m22 2-7 20-4-9-9-4zM22 2 11 13" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  sparkles: (
    <>
      <path d="m12 3 1.1 3.4L16.5 7.5l-3.4 1.1L12 12l-1.1-3.4-3.4-1.1 3.4-1.1zM19 14l.7 2.3L22 17l-2.3.7L19 20l-.7-2.3L16 17l2.3-.7zM5 13l.7 2.3L8 16l-2.3.7L5 19l-.7-2.3L2 16l2.3-.7z" />
    </>
  ),
  star: (
    <>
      <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />
    </>
  ),
};

export function Icon({
  name,
  size = 18,
  fill = 'none',
}: {
  name: IconName;
  size?: number;
  fill?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}


function BrandLogo({ brand, label }: { brand: BrandName; label?: string }) {
  const logos: Record<BrandName, string> = {
    notion: notionLogo,
    figma: figmaLogo,
    linear: linearLogo,
    vercel: vercelLogo,
    claude: claudeLogo,
    openai: openAILogo,
    apple: appleLogo,
    "google-calendar": googleCalendarLogo,
  };
  return (
    <span className={`brand-logo brand-${brand}`} aria-label={label || brand}>
      <img src={logos[brand]} alt="" />
    </span>
  );
}



function BrandAvatar({ small = false }: { small?: boolean }) {
  return (
    <img
      className={`brand-avatar ${small ? "brand-avatar-small" : ""}`}
      src={auraMailDark}
      alt="Avatar AuraMail"
    />
  );
}


function GoogleLogo() {
  return (
    <svg className="provider-official-logo" viewBox="0 0 24 24" aria-label="Google">
      <path
        fill="#4285F4"
        d="M21.6 12.23c0-.71-.06-1.4-.18-2.05H12v3.87h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.33 2.98-7.35Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.7 0 4.97-.9 6.63-2.42l-3.24-2.51c-.9.6-2.05.96-3.39.96-2.61 0-4.82-1.76-5.61-4.13H3.04v2.59A10 10 0 0 0 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.39 13.9A6.02 6.02 0 0 1 6.07 12c0-.66.11-1.3.32-1.9V7.51H3.04A10 10 0 0 0 2 12c0 1.61.39 3.14 1.04 4.49l3.35-2.59Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.97c1.47 0 2.79.5 3.83 1.5L18.7 4.6A9.63 9.63 0 0 0 12 2a10 10 0 0 0-8.96 5.51l3.35 2.59C7.18 7.73 9.39 5.97 12 5.97Z"
      />
    </svg>
  );
}



function MicrosoftLogo() {
  return (
    <svg className="provider-official-logo" viewBox="0 0 24 24" aria-label="Microsoft">
      <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
      <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
      <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
      <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
    </svg>
  );
}



function LocalMachineLogo() {
  return (
    <svg className="local-machine-logo" viewBox="0 0 24 24" aria-label="Modèle IA local">
      <rect x="2.5" y="3.5" width="19" height="15" rx="3" fill="#24312d" />
      <path d="M8 21h8M12 18.5V21" fill="none" stroke="#52665f" strokeWidth="1.5" />
      <path
        d="m7 9 5-2.5L17 9M7 9l5 3 5-3M12 6.5V12"
        fill="none"
        stroke="#d8e6e1"
        strokeWidth="1.15"
        strokeLinecap="round"
      />
      <circle cx="7" cy="9" r="2" fill="#7C67E7" />
      <circle cx="12" cy="6.5" r="2" fill="#55B594" />
      <circle cx="17" cy="9" r="2" fill="#E39A52" />
      <circle cx="12" cy="12" r="2.2" fill="#F2F5F4" />
      <circle cx="12" cy="12" r=".75" fill="#52665F" />
      <path d="M6 15.7h12" stroke="#52665f" strokeWidth=".8" strokeLinecap="round" />
    </svg>
  );
}


function Toggle({
  defaultOn = true,
  label,
  description,
  checked,
  onChange,
}: {
  defaultOn?: boolean;
  label: string;
  description: string;
  checked?: boolean;
  onChange?: (value: boolean) => void;
}) {
  const [internalOn, setInternalOn] = useState(defaultOn);
  const on = checked ?? internalOn;
  const change = () => {
    const next = !on;
    setInternalOn(next);
    onChange?.(next);
  };
  return (
    <button className="setting-toggle-row" onClick={change}>
      <span>
        <b>{label}</b>
        <small>{description}</small>
      </span>
      <i className={on ? "on" : ""}>
        <em />
      </i>
    </button>
  );
}



function SettingsTitle({
  title,
  description,
  badge,
}: {
  title: string;
  description: string;
  badge?: string;
}) {
  return (
    <div className="settings-title">
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {badge && <span>{badge}</span>}
    </div>
  );
}



function RuleCard({
  color,
  name,
  count,
  condition,
  second,
}: {
  color: string;
  name: string;
  count: string;
  condition: string;
  second: string;
}) {
  return (
    <article className="rule-card">
      <div className="rule-card-title">
        <i style={{ background: color }} />
        <b>{name}</b>
        <span>{count}</span>
        <button>
          <Icon name="more" size={17} />
        </button>
      </div>
      <div className="rule-flow">
        <span>Si</span>
        <p>
          {condition}
          <small>{second}</small>
        </p>
        <Icon name="arrowLeft" size={15} />
        <span>Alors</span>
        <b>Ajouter le tag</b>
      </div>
    </article>
  );
}



function AccountConnectionModal({
  onClose,
  onConnected,
}: {
  onClose: () => void;
  onConnected: () => void;
}) {
  const [provider, setProvider] = useState<"google" | "microsoft" | "imap" | null>(null);
  const [status, setStatus] = useState<"form" | "connecting" | "success">("form");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const connect = (event: FormEvent) => {
    event.preventDefault();
    setStatus("connecting");
    window.setTimeout(() => setStatus("success"), 1200);
  };

  return (
    <div className="account-connect-backdrop" onMouseDown={onClose}>
      <section className="account-connect-modal" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div>
            <img src={auraMailDark} alt="" />
            <span>
              <b>Connecter une boîte mail</b>
              <small>
                {provider ? "Configuration du nouveau compte" : "Ajoutez un compte à AuraMail"}
              </small>
            </span>
          </div>
          <button onClick={onClose} aria-label="Fermer">
            <Icon name="close" size={18} />
          </button>
        </header>

        {status === "connecting" ? (
          <div className="account-connecting">
            <span className={`connection-provider-logo ${provider || ""}`}>
              {provider === "google" ? (
                <GoogleLogo />
              ) : provider === "microsoft" ? (
                <MicrosoftLogo />
              ) : (
                <Icon name="mail" size={23} />
              )}
            </span>
            <div className="connection-loader">
              <i />
            </div>
            <h2>Connexion sécurisée en cours…</h2>
            <p>Vérification du compte et synchronisation des dossiers.</p>
            <div className="connection-steps">
              <span className="done">
                <Icon name="check" size={12} />
                Identifiants vérifiés
              </span>
              <span>
                <i />
                Connexion au serveur
              </span>
              <span>
                <i />
                Préparation de la boîte
              </span>
            </div>
          </div>
        ) : status === "success" ? (
          <div className="account-success">
            <span>
              <Icon name="check" size={26} />
            </span>
            <h2>Votre compte est connecté</h2>
            <p>
              AuraMail commence à synchroniser vos messages, contacts et calendriers en
              arrière-plan.
            </p>
            <div className="connected-summary">
              <Icon name="mail" size={17} />
              <div>
                <b>Nouveau compte</b>
                <small>Synchronisation initiale en cours</small>
              </div>
              <i />
            </div>
            <button onClick={onConnected}>Accéder à ma boîte</button>
          </div>
        ) : !provider ? (
          <div className="provider-selection">
            <div className="provider-intro">
              <span>
                <Icon name="mail" size={20} />
              </span>
              <div>
                <h2>Choisissez votre fournisseur</h2>
                <p>Vos messages restent privés et sont synchronisés de façon sécurisée.</p>
              </div>
            </div>
            <button className="provider-choice google" onClick={() => setProvider("google")}>
              <span>
                <GoogleLogo />
              </span>
              <div>
                <b>Continuer avec Google</b>
                <small>Gmail et Google Workspace</small>
              </div>
              <Icon name="arrowLeft" size={16} />
            </button>
            <button className="provider-choice microsoft" onClick={() => setProvider("microsoft")}>
              <span>
                <MicrosoftLogo />
              </span>
              <div>
                <b>Continuer avec Microsoft</b>
                <small>Outlook, Hotmail et Microsoft 365</small>
              </div>
              <Icon name="arrowLeft" size={16} />
            </button>
            <div className="provider-divider">
              <i />
              <span>ou</span>
              <i />
            </div>
            <button className="provider-choice imap" onClick={() => setProvider("imap")}>
              <span>
                <Icon name="settings" size={18} />
              </span>
              <div>
                <b>Configuration IMAP classique</b>
                <small>Pour tout autre fournisseur de messagerie</small>
              </div>
              <Icon name="arrowLeft" size={16} />
            </button>
            <div className="connection-privacy">
              <Icon name="check" size={14} />
              <p>Connexion chiffrée. AuraMail ne stocke jamais votre mot de passe en clair.</p>
            </div>
          </div>
        ) : (
          <form className="provider-form" onSubmit={connect}>
            <button
              type="button"
              className="provider-back"
              onClick={() => {
                setProvider(null);
                setShowAdvanced(false);
              }}
            >
              <Icon name="arrowLeft" size={15} />
              Changer de fournisseur
            </button>

            <div className="selected-provider">
              <span className={provider}>
                {provider === "google" ? (
                  <GoogleLogo />
                ) : provider === "microsoft" ? (
                  <MicrosoftLogo />
                ) : (
                  <Icon name="mail" size={20} />
                )}
              </span>
              <div>
                <h2>
                  {provider === "google"
                    ? "Google"
                    : provider === "microsoft"
                      ? "Microsoft"
                      : "Configuration IMAP"}
                </h2>
                <p>
                  {provider === "imap"
                    ? "Renseignez les paramètres fournis par votre hébergeur."
                    : "Vous serez redirigé vers une page de connexion sécurisée."}
                </p>
              </div>
            </div>

            {provider === "imap" ? (
              <>
                <div className="provider-form-grid">
                  <label className="full">
                    <span>Adresse e-mail</span>
                    <input required autoFocus type="email" placeholder="vous@exemple.fr" />
                  </label>
                  <label className="full">
                    <span>Mot de passe</span>
                    <input
                      required
                      type="password"
                      placeholder="Mot de passe ou mot de passe d’application"
                    />
                  </label>
                  <label className="full">
                    <span>Nom d’utilisateur</span>
                    <input placeholder="Généralement votre adresse e-mail" />
                  </label>
                </div>
                <button
                  type="button"
                  className="advanced-server-toggle"
                  onClick={() => setShowAdvanced((value) => !value)}
                >
                  Paramètres des serveurs
                  <Icon name="chevronDown" size={14} />
                </button>
                {showAdvanced && (
                  <div className="server-settings">
                    <div>
                      <b>Serveur entrant</b>
                      <span>IMAP</span>
                    </div>
                    <div className="server-fields">
                      <label>
                        <span>Serveur</span>
                        <input required placeholder="imap.exemple.fr" />
                      </label>
                      <label className="port">
                        <span>Port</span>
                        <input defaultValue="993" />
                      </label>
                      <label>
                        <span>Sécurité</span>
                        <select defaultValue="SSL / TLS">
                          <option>SSL / TLS</option>
                          <option>STARTTLS</option>
                          <option>Aucune</option>
                        </select>
                      </label>
                    </div>
                    <div>
                      <b>Serveur sortant</b>
                      <span>SMTP</span>
                    </div>
                    <div className="server-fields">
                      <label>
                        <span>Serveur</span>
                        <input required placeholder="smtp.exemple.fr" />
                      </label>
                      <label className="port">
                        <span>Port</span>
                        <input defaultValue="465" />
                      </label>
                      <label>
                        <span>Sécurité</span>
                        <select defaultValue="SSL / TLS">
                          <option>SSL / TLS</option>
                          <option>STARTTLS</option>
                          <option>Aucune</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="oauth-account">
                <label>
                  <span>Adresse e-mail</span>
                  <input
                    required
                    autoFocus
                    type="email"
                    placeholder={provider === "google" ? "nom@gmail.com" : "nom@outlook.com"}
                  />
                </label>
                <div className="oauth-permissions">
                  <span>Autorisations demandées</span>
                  <div>
                    <Icon name="mail" size={14} />
                    Lire et envoyer vos messages
                  </div>
                  <div>
                    <Icon name="users" size={14} />
                    Synchroniser vos contacts
                  </div>
                  <div>
                    <Icon name="calendar" size={14} />
                    Synchroniser vos calendriers
                  </div>
                </div>
              </div>
            )}

            <footer>
              <button type="button" onClick={onClose}>
                Annuler
              </button>
              <button type="submit">
                {provider === "imap" ? "Tester et connecter" : "Continuer"}
                <Icon name="arrowLeft" size={14} />
              </button>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}



function AIProviderModal({
  provider,
  active,
  onClose,
  onSave,
}: {
  provider: AIProvider;
  active: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  const [testStatus, setTestStatus] = useState<"idle" | "testing" | "success">("idle");
  const metadata = {
    claude: {
      name: "Claude",
      company: "Anthropic",
      mark: "C",
      description: "Excellent pour la lecture de longs fils et les réponses nuancées.",
      className: "claude",
    },
    openai: {
      name: "OpenAI",
      company: "API compatible",
      mark: "O",
      description: "Utilisez OpenAI ou toute API compatible avec son protocole.",
      className: "openai",
    },
    local: {
      name: "Modèle local",
      company: "Endpoint privé",
      mark: "L",
      description: "Connectez AuraMail à Ollama, LM Studio, vLLM ou votre propre serveur.",
      className: "local",
    },
    auramate: {
      name: "AuraMate",
      company: "Architecture hybride",
      mark: "A",
      description: "Le moteur natif d’AuraMail, rapide, privé et spécialisé pour l’e-mail.",
      className: "auramate",
    },
  }[provider];

  const testConnection = () => {
    setTestStatus("testing");
    window.setTimeout(() => setTestStatus("success"), 900);
  };

  return (
    <div className="ai-provider-backdrop" onMouseDown={onClose}>
      <form
        className="ai-provider-modal"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <header>
          <div>
            <span className={`ai-provider-mark ${metadata.className}`}>
              {provider === "claude" ? (
                <BrandLogo brand="claude" label="Claude" />
              ) : provider === "openai" ? (
                <BrandLogo brand="openai" label="OpenAI" />
              ) : provider === "auramate" ? (
                <img src={auraMailDark} alt="AuraMate" />
              ) : (
                <LocalMachineLogo />
              )}
            </span>
            <div>
              <b>Configurer {metadata.name}</b>
              <small>{metadata.company}</small>
            </div>
          </div>
          <button type="button" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="ai-provider-modal-body">
          <div className="provider-description">
            <Icon name="sparkles" size={16} />
            <p>{metadata.description}</p>
            {active && <span>Actif</span>}
          </div>

          {provider === "claude" && (
            <>
              <div className="provider-config-fields">
                <label className="full">
                  <span>Clé API Anthropic</span>
                  <input required type="password" placeholder="sk-ant-••••••••••••••••" />
                  <small>La clé est chiffrée et n’est jamais incluse dans vos messages.</small>
                </label>
                <label>
                  <span>Modèle</span>
                  <select defaultValue="Claude 3.5 Sonnet">
                    <option>Claude 3.5 Sonnet</option>
                    <option>Claude 3.5 Haiku</option>
                    <option>Claude 3 Opus</option>
                  </select>
                </label>
                <label>
                  <span>Contexte maximal</span>
                  <select defaultValue="Automatique">
                    <option>Automatique</option>
                    <option>32 000 tokens</option>
                    <option>100 000 tokens</option>
                    <option>200 000 tokens</option>
                  </select>
                </label>
              </div>
            </>
          )}

          {provider === "openai" && (
            <div className="provider-config-fields">
              <label className="full">
                <span>Clé API</span>
                <input required type="password" placeholder="sk-••••••••••••••••" />
              </label>
              <label className="full endpoint-field">
                <span>URL du point de terminaison</span>
                <input required type="url" defaultValue="https://api.openai.com/v1" />
                <small>
                  Modifiable pour OpenRouter, Azure OpenAI, Groq ou toute API compatible.
                </small>
              </label>
              <label>
                <span>Modèle</span>
                <input required defaultValue="gpt-4o-mini" />
              </label>
              <label>
                <span>Organisation</span>
                <input placeholder="Optionnel" />
              </label>
            </div>
          )}

          {provider === "local" && (
            <>
              <div className="local-provider-notice">
                <Icon name="settings" size={16} />
                <div>
                  <b>Traitement entièrement local</b>
                  <p>Le contenu de vos messages ne quitte pas votre réseau.</p>
                </div>
              </div>
              <div className="provider-config-fields">
                <label className="full endpoint-field">
                  <span>URL de terminaison</span>
                  <input required type="url" defaultValue="http://localhost:11434/v1" />
                  <small>Ollama, LM Studio et endpoints compatibles OpenAI sont supportés.</small>
                </label>
                <label>
                  <span>Nom du modèle</span>
                  <input required defaultValue="auramate-v1" />
                </label>
                <label>
                  <span>Clé ou jeton</span>
                  <input type="password" placeholder="Optionnel" />
                </label>
              </div>
              <Toggle
                label="Autoriser les connexions réseau locales"
                description="Nécessaire pour joindre un serveur sur votre réseau."
              />
            </>
          )}

          {provider === "auramate" && (
            <>
              <div className="auramate-architecture">
                <div>
                  <span className="auramate-node decision">L</span>
                  <div>
                    <b>Laya léger</b>
                    <small>Décisions, triage et routage</small>
                  </div>
                  <em>Rapide</em>
                </div>
                <i>
                  <Icon name="arrowLeft" size={14} />
                </i>
                <div>
                  <span className="auramate-node custom">A</span>
                  <div>
                    <b>Modèle Aura sur mesure</b>
                    <small>Résumé et rédaction d’e-mails</small>
                  </div>
                  <em>Spécialisé</em>
                </div>
              </div>
              <div className="auramate-benefits">
                <div>
                  <Icon name="bolt" size={15} />
                  <span>
                    <b>Décisions instantanées</b>
                    <small>Laya choisit l’action et le modèle adapté à chaque demande.</small>
                  </span>
                </div>
                <div>
                  <Icon name="mail" size={15} />
                  <span>
                    <b>Entraîné pour l’e-mail</b>
                    <small>Un petit modèle optimisé pour résumer, classer et rédiger.</small>
                  </span>
                </div>
                <div>
                  <Icon name="check" size={15} />
                  <span>
                    <b>Aucune configuration</b>
                    <small>Mises à jour et routage gérés automatiquement par AuraMail.</small>
                  </span>
                </div>
              </div>
              <div className="auramate-mode">
                <span>Mode de confidentialité</span>
                <div className="segmented-setting">
                  <button type="button" className="active">
                    Hybride
                  </button>
                  <button type="button">Local prioritaire</button>
                  <button type="button">Performance</button>
                </div>
              </div>
            </>
          )}

          {provider !== "auramate" && (
            <div className={`provider-test-result ${testStatus}`}>
              <button type="button" onClick={testConnection} disabled={testStatus === "testing"}>
                {testStatus === "testing" ? (
                  <>
                    <i />
                    Test en cours…
                  </>
                ) : testStatus === "success" ? (
                  <>
                    <Icon name="check" size={14} />
                    Connexion réussie
                  </>
                ) : (
                  <>
                    <Icon name="bolt" size={14} />
                    Tester la connexion
                  </>
                )}
              </button>
              {testStatus === "success" && <span>Réponse reçue en 184 ms</span>}
            </div>
          )}
        </div>

        <footer>
          <span>
            <Icon name="check" size={13} />
            Configuration stockée de façon sécurisée
          </span>
          <div>
            <button type="button" onClick={onClose}>
              Annuler
            </button>
            <button type="submit">{active ? "Enregistrer" : "Enregistrer et activer"}</button>
          </div>
        </footer>
      </form>
    </div>
  );
}



function AIProviderFirstRun({
  onSkip,
  onComplete,
}: {
  onSkip: () => void;
  onComplete: (provider: AIProvider) => void;
}) {
  const [selected, setSelected] = useState<AIProvider | null>(null);
  const [stage, setStage] = useState<"choose" | "configure" | "downloading" | "ready">("choose");
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (stage !== "downloading") return;
    const timer = window.setInterval(() => {
      setProgress((value) => {
        const next = Math.min(value + 3, 100);
        if (next === 100) {
          window.clearInterval(timer);
          window.setTimeout(() => setStage("ready"), 350);
        }
        return next;
      });
    }, 110);
    return () => window.clearInterval(timer);
  }, [stage]);

  const choose = (provider: AIProvider) => {
    setSelected(provider);
    if (provider === "auramate") {
      setProgress(0);
      setStage("downloading");
    } else {
      setStage("configure");
    }
  };

  return (
    <div className="ai-first-run-backdrop">
      <section className="ai-first-run-modal">
        <header>
          <div>
            <img src={auraMailDark} alt="" />
            <span>
              <b>Votre boîte est connectée</b>
              <small>Dernière étape facultative</small>
            </span>
          </div>
          <button onClick={onSkip}>
            Passer
            <Icon name="arrowLeft" size={14} />
          </button>
        </header>

        {stage === "choose" && (
          <div className="ai-first-run-choose">
            <div className="first-run-intro">
              <span>
                <Icon name="sparkles" size={20} />
              </span>
              <div>
                <h2>Souhaitez-vous configurer l’intelligence Aura ?</h2>
                <p>
                  Aucun fournisseur n’est activé par défaut. Vous pouvez choisir maintenant ou
                  continuer sans IA.
                </p>
              </div>
            </div>
            <div className="first-run-provider-grid">
              <button onClick={() => choose("auramate")} className="recommended">
                <span className="ai-provider-mark auramate">
                  <img src={auraMailDark} alt="AuraMate" />
                </span>
                <div>
                  <b>AuraMate</b>
                  <small>Laya léger + modèle Aura sur mesure</small>
                </div>
                <em>Recommandé</em>
              </button>
              <button onClick={() => choose("claude")}>
                <span className="ai-provider-mark claude">
                  <BrandLogo brand="claude" label="Claude" />
                </span>
                <div>
                  <b>Claude</b>
                  <small>Connexion avec une clé Anthropic</small>
                </div>
              </button>
              <button onClick={() => choose("openai")}>
                <span className="ai-provider-mark openai">
                  <BrandLogo brand="openai" label="OpenAI" />
                </span>
                <div>
                  <b>OpenAI compatible</b>
                  <small>Clé API et URL personnalisable</small>
                </div>
              </button>
              <button onClick={() => choose("local")}>
                <span className="ai-provider-mark local">
                  <LocalMachineLogo />
                </span>
                <div>
                  <b>Modèle local</b>
                  <small>Ollama, LM Studio ou endpoint privé</small>
                </div>
              </button>
            </div>
            <div className="first-run-privacy">
              <Icon name="check" size={14} />
              <span>
                <b>Vous gardez le contrôle</b>
                <small>Le fournisseur peut être changé ou désactivé à tout moment.</small>
              </span>
            </div>
          </div>
        )}

        {stage === "configure" && selected && (
          <form
            className="first-run-configure"
            onSubmit={(event) => {
              event.preventDefault();
              onComplete(selected);
            }}
          >
            <button type="button" onClick={() => setStage("choose")}>
              <Icon name="arrowLeft" size={14} />
              Retour aux fournisseurs
            </button>
            <div className="first-run-selected">
              <span className={`ai-provider-mark ${selected}`}>
                {selected === "claude" ? (
                  <BrandLogo brand="claude" label="Claude" />
                ) : selected === "openai" ? (
                  <BrandLogo brand="openai" label="OpenAI" />
                ) : (
                  <LocalMachineLogo />
                )}
              </span>
              <div>
                <h2>
                  Configurer{" "}
                  {selected === "claude"
                    ? "Claude"
                    : selected === "openai"
                      ? "OpenAI compatible"
                      : "le modèle local"}
                </h2>
                <p>Les identifiants seront stockés de façon chiffrée.</p>
              </div>
            </div>
            <div className="first-run-fields">
              {selected !== "local" && (
                <label>
                  <span>Clé API</span>
                  <input required type="password" placeholder="••••••••••••••••••••" />
                </label>
              )}
              {(selected === "openai" || selected === "local") && (
                <label>
                  <span>URL du point de terminaison</span>
                  <input
                    required
                    type="url"
                    defaultValue={
                      selected === "openai"
                        ? "https://api.openai.com/v1"
                        : "http://localhost:11434/v1"
                    }
                  />
                </label>
              )}
              <label>
                <span>Modèle</span>
                <input
                  required
                  defaultValue={
                    selected === "claude"
                      ? "claude-3-5-sonnet"
                      : selected === "openai"
                        ? "gpt-4o-mini"
                        : "auramate-v1"
                  }
                />
              </label>
            </div>
            <footer>
              <button type="button" onClick={onSkip}>
                Configurer plus tard
              </button>
              <button type="submit">Tester et activer</button>
            </footer>
          </form>
        )}

        {stage === "downloading" && (
          <div className="auramate-download">
            <div className="download-visual">
              <span>
                <img src={auraMailDark} alt="" />
              </span>
              <i />
              <span className="machine">
                <LocalMachineLogo />
              </span>
            </div>
            <h2>Installation d’AuraMate</h2>
            <p>Téléchargement du combo optimisé pour votre appareil.</p>
            <div className="download-total">
              <div>
                <span>Progression totale</span>
                <b>{progress}%</b>
              </div>
              <i>
                <em style={{ width: `${progress}%` }} />
              </i>
              <small>{Math.round((progress / 100) * 1.1 * 10) / 10} Go sur 1,1 Go</small>
            </div>
            <div className="download-models">
              <div>
                <span className="auramate-node decision">L</span>
                <div>
                  <b>Laya léger</b>
                  <small>Moteur de décision · 420 Mo</small>
                  <i>
                    <em style={{ width: `${Math.min(progress * 1.5, 100)}%` }} />
                  </i>
                </div>
                <strong>{progress >= 67 ? "Installé" : "Téléchargement"}</strong>
              </div>
              <div>
                <span className="auramate-node custom">A</span>
                <div>
                  <b>Modèle Aura sur mesure</b>
                  <small>Résumé et rédaction · 680 Mo</small>
                  <i>
                    <em style={{ width: `${Math.max(0, (progress - 35) * 1.54)}%` }} />
                  </i>
                </div>
                <strong>{progress < 35 ? "En attente" : "Téléchargement"}</strong>
              </div>
            </div>
            <div className="download-note">
              <Icon name="check" size={14} />
              L’installation continue même si vous fermez cette fenêtre.
            </div>
          </div>
        )}

        {stage === "ready" && (
          <div className="auramate-ready">
            <span>
              <Icon name="check" size={27} />
            </span>
            <h2>AuraMate est prêt</h2>
            <p>
              Laya et le modèle Aura sont installés. AuraMail peut maintenant trier, résumer et
              rédiger localement.
            </p>
            <div>
              <span>
                <b>1,1 Go</b>
                <small>Espace utilisé</small>
              </span>
              <span>
                <b>2 modèles</b>
                <small>Installés</small>
              </span>
              <span>
                <b>Privé</b>
                <small>Traitement local</small>
              </span>
            </div>
            <button onClick={() => onComplete("auramate")}>Terminer la configuration</button>
          </div>
        )}
      </section>
    </div>
  );
}



export interface SettingsViewProps {
  activeTab?: string;
  setActiveTab?: (tab: string) => void;
  settingsTab?: string;
  setSettingsTab?: (tab: string) => void;
  inboxLayout?: "list" | "bento";
  setInboxLayout?: (layout: "list" | "bento") => void;
  theme?: "light" | "dark" | "system";
  setTheme?: (theme: "light" | "dark" | "system") => void;
  themeMode?: string;
  setThemeMode?: (m: any) => void;
  themePalette?: any;
  setThemePalettes?: any;
  density?: "compact" | "comfortable" | "spacious";
  setDensity?: (density: "compact" | "comfortable" | "spacious") => void;
  animations?: boolean;
  setAnimations?: (value: boolean) => void;
  messagePreview?: boolean;
  setMessagePreview?: (value: boolean) => void;
  aiProvider?: AIProvider | null;
  setAiProvider?: (provider: AIProvider) => void;
  notify?: (message: string) => void;
  onNotify?: (message: string) => void;
  connectedMailboxes?: ConnectedMailbox[];
  selectedMailboxId?: string;
  onAddAccount?: () => void;
  onRemoveMailbox?: (mb: ConnectedMailbox) => void;
  onSignatureChange?: (accountId: string, sig: string) => void;
  syncSettings?: SyncSettings;
  onUpdateSyncSettings?: (patch: Partial<SyncSettings>) => void;
  lastSyncTime?: string;
  onResetAllTags?: (accountId?: string) => Promise<void> | void;
}

export function SettingsView({
  activeTab: activeTabProp,
  setActiveTab: setActiveTabProp,
  settingsTab,
  setSettingsTab,
  inboxLayout: inboxLayoutProp,
  setInboxLayout: setInboxLayoutProp,
  theme: themeProp,
  setTheme: setThemeProp,
  density: densityProp,
  setDensity: setDensityProp,
  animations: animationsProp,
  setAnimations: setAnimationsProp,
  messagePreview: messagePreviewProp,
  setMessagePreview: setMessagePreviewProp,
  aiProvider: aiProviderProp,
  setAiProvider: setAiProviderProp,
  notify: notifyProp,
  onNotify,
  connectedMailboxes = [],
  selectedMailboxId,
  onAddAccount,
  onRemoveMailbox,
  onSignatureChange: _onSignatureChange,
}: SettingsViewProps) {
  const [internalTab, setInternalTab] = useState('Compte');
  const activeTab = activeTabProp ?? (settingsTab === 'AuraMate & IA' ? 'Aura IA' : settingsTab === 'Catégories & Règles' ? 'Tags & règles' : settingsTab === 'Comptes' ? 'Compte' : settingsTab ?? internalTab);
  const setActiveTab = (t: string) => {
    setActiveTabProp?.(t);
    setSettingsTab?.(t);
    setInternalTab(t);
  };

  const [internalInboxLayout, setInternalInboxLayout] = useState<'list' | 'bento'>('list');
  const inboxLayout = inboxLayoutProp ?? internalInboxLayout;
  const setInboxLayout = setInboxLayoutProp ?? setInternalInboxLayout;

  const [internalTheme, setInternalTheme] = useState<'light' | 'dark' | 'system'>('light');
  const theme = themeProp ?? internalTheme;
  const setTheme = setThemeProp ?? setInternalTheme;

  const [internalDensity, setInternalDensity] = useState<'compact' | 'comfortable' | 'spacious'>('comfortable');
  const density = densityProp ?? internalDensity;
  const setDensity = setDensityProp ?? setInternalDensity;

  const [internalAnimations, setInternalAnimations] = useState(true);
  const animations = animationsProp ?? internalAnimations;
  const setAnimations = setAnimationsProp ?? setInternalAnimations;

  const [internalPreview, setInternalPreview] = useState(true);
  const messagePreview = messagePreviewProp ?? internalPreview;
  const setMessagePreview = setMessagePreviewProp ?? setInternalPreview;

  const [internalAiProvider, setInternalAiProvider] = useState<AIProvider | null>('auramate');
  const aiProvider = aiProviderProp !== undefined ? aiProviderProp : internalAiProvider;
  const setAiProvider = setAiProviderProp ?? setInternalAiProvider;

  const notify = (msg: string) => {
    notifyProp?.(msg);
    onNotify?.(msg);
  };
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [accountConnectionOpen, setAccountConnectionOpen] = useState(false);
  const [aiProviderModal, setAiProviderModal] = useState<AIProvider | null>(null);
  const [aiFirstRunOpen, setAiFirstRunOpen] = useState(false);
  const [secondCondition, setSecondCondition] = useState(false);
  const [customRules, setCustomRules] = useState<
    { name: string; color: string; condition: string; action: string }[]
  >([]);
  const tabs: [string, IconName][] = [
    ["Compte", "users"],
    ["Aura IA", "sparkles"],
    ["Tags & règles", "bolt"],
    ["Apparence", "at"],
    ["Notifications", "mail"],
    ["Confidentialité", "settings"],
  ];

  return (
    <section className="settings-view">
      <header className="settings-header">
        <div>
          <h1>Paramètres</h1>
          <p>Personnalisez AuraMail selon votre façon de travailler.</p>
        </div>
        <button onClick={() => notify("Paramètres enregistrés")}>
          <Icon name="check" size={15} />
          Enregistrer
        </button>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav">
          {tabs.map(([label, icon]) => (
            <button
              key={label}
              className={activeTab === label ? "active" : ""}
              onClick={() => setActiveTab(label)}
            >
              <Icon name={icon} size={16} />
              {label}
            </button>
          ))}
        </nav>
        <div className="settings-content">
          {activeTab === "Compte" && (
            <>
              <SettingsTitle title="Compte" description="Vos informations et comptes connectés." />
              <div className="settings-card profile-settings">
                <BrandAvatar />
                <div>
                  <b>Compte non connecté</b>
                  <span>Ajoutez votre adresse email ci-dessous</span>
                  <small>Le logo AuraMail est utilisé comme avatar par défaut.</small>
                </div>
                <button>Modifier</button>
              </div>
              <div className="settings-card">
                <h3>Comptes de messagerie</h3>
                {connectedMailboxes.length > 0 ? (
                  connectedMailboxes.map(mb => (
                    <div key={mb.id} className="connected-account">
                      <span className="provider-mark">
                        {mb.provider === 'google' ? (
                          <GoogleLogo />
                        ) : mb.provider === 'microsoft' ? (
                          <MicrosoftLogo />
                        ) : (
                          <Icon name="mail" size={16} />
                        )}
                      </span>
                      <div>
                        <b>{mb.displayName || (mb.provider === 'google' ? 'Google Workspace' : mb.provider === 'microsoft' ? 'Microsoft 365' : 'IMAP')}</b>
                        <small>{mb.email} · {mb.id === selectedMailboxId ? 'Synchronisé (Actif)' : 'Connecté'}</small>
                      </div>
                      <i />
                      {onRemoveMailbox && (
                        <button type="button" onClick={() => onRemoveMailbox(mb)} title="Supprimer le compte">
                          <Icon name="trash" size={13} />
                        </button>
                      )}
                      <button type="button">Gérer</button>
                    </div>
                  ))
                ) : (
                  <div className="connected-account">
                    <span className="provider-mark">
                      <GoogleLogo />
                    </span>
                    <div>
                      <b>Google Workspace</b>
                      <small>noe@aurastudio.fr · Synchronisé</small>
                    </div>
                    <i />
                    <button>Gérer</button>
                  </div>
                )}
                <button
                  className="secondary-setting-button"
                  onClick={() => {
                    if (onAddAccount) onAddAccount();
                    else setAccountConnectionOpen(true);
                  }}
                >
                  + Ajouter un compte
                </button>
              </div>
              <div className="settings-card">
                <h3>Signature</h3>
                <div className="signature-preview">
                  Votre nom
                  <br />
                  <span>Votre signature email</span>
                </div>
                <Toggle
                  label="Ajouter automatiquement ma signature"
                  description="Sur les nouveaux messages et les réponses."
                />
              </div>
            </>
          )}

          {activeTab === "Aura IA" && (
            <>
              <SettingsTitle
                title="Aura IA"
                description="Choisissez comment l’intelligence artificielle vous assiste."
                badge={aiProvider ? "Actif" : "Non configuré"}
              />
              <div className="settings-card ai-provider-settings">
                <div className="ai-provider-heading">
                  <div>
                    <h3>Fournisseur de modèles</h3>
                    <p>Choisissez le moteur utilisé par Aura pour analyser et rédiger.</p>
                  </div>
                  <span>{aiProvider ? "1 actif" : "Aucun actif"}</span>
                </div>
                <div className="ai-provider-grid">
                  {[
                    {
                      id: "auramate" as AIProvider,
                      name: "AuraMate",
                      mark: "A",
                      detail: "Hybride privé",
                      tone: "auramate",
                    },
                    {
                      id: "claude" as AIProvider,
                      name: "Claude",
                      mark: "C",
                      detail: "Anthropic",
                      tone: "claude",
                    },
                    {
                      id: "openai" as AIProvider,
                      name: "OpenAI",
                      mark: "O",
                      detail: "API compatible",
                      tone: "openai",
                    },
                    {
                      id: "local" as AIProvider,
                      name: "Local",
                      mark: "L",
                      detail: "Endpoint privé",
                      tone: "local",
                    },
                  ].map((provider) => (
                    <button
                      key={provider.id}
                      className={aiProvider === provider.id ? "active" : ""}
                      onClick={() => setAiProviderModal(provider.id)}
                    >
                      <span className={`ai-provider-mark ${provider.tone}`}>
                        {provider.id === "claude" ? (
                          <BrandLogo brand="claude" label="Claude" />
                        ) : provider.id === "openai" ? (
                          <BrandLogo brand="openai" label="OpenAI" />
                        ) : provider.id === "auramate" ? (
                          <img src={auraMailDark} alt="AuraMate" />
                        ) : (
                          <LocalMachineLogo />
                        )}
                      </span>
                      <div>
                        <b>{provider.name}</b>
                        <small>{provider.detail}</small>
                      </div>
                      {aiProvider === provider.id ? (
                        <i>
                          <Icon name="check" size={11} />
                        </i>
                      ) : (
                        <Icon name="chevronDown" size={13} />
                      )}
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-card ai-settings-hero">
                <span>
                  <Icon name="sparkles" size={20} />
                </span>
                <div>
                  <b>Aura apprend de votre organisation</b>
                  <p>
                    L’analyse reste privée et s’adapte à vos décisions de tri sans utiliser le
                    contenu à des fins publicitaires.
                  </p>
                </div>
              </div>
              <div className="settings-card">
                <h3>Fonctions intelligentes</h3>
                <Toggle
                  label="Triage automatique"
                  description="Classe les messages selon leur importance."
                />
                <Toggle
                  label="Détection des échéances"
                  description="Repère les dates et actions attendues dans vos mails."
                />
                <Toggle
                  label="Réponses suggérées"
                  description="Prépare des réponses courtes adaptées au contexte."
                />
                <Toggle
                  label="Résumés de conversations"
                  description="Condense les échanges de plus de trois messages."
                />
              </div>
              <div className="settings-card">
                <h3>Niveau d’autonomie</h3>
                <div className="segmented-setting">
                  <button>Prudent</button>
                  <button className="active">Équilibré</button>
                  <button>Proactif</button>
                </div>
                <p className="setting-help">
                  Aura propose des actions mais vous laisse toujours la décision finale.
                </p>
              </div>
            </>
          )}

          {activeTab === "Tags & règles" && (
            <>
              <SettingsTitle
                title="Tags & règles"
                description="Les espaces de la barre latérale sont générés par vos tags."
              />
              <div className="tag-explainer">
                <Icon name="sparkles" size={17} />
                <p>
                  Aura applique les tags selon vos règles. Chaque tag devient automatiquement un
                  espace dans la barre latérale.
                </p>
              </div>
              <div className="rules-list">
                <RuleCard
                  color="#7c67e7"
                  name="Aura Studio"
                  count="8 mails"
                  condition="Expéditeur finit par @aurastudio.fr"
                  second="ou contient “Aura”, “design”, “produit”"
                />
                <RuleCard
                  color="#e99852"
                  name="Personnel"
                  count="4 mails"
                  condition="Contact présent dans la liste Personnel"
                  second="et adresse différente du domaine professionnel"
                />
                <RuleCard
                  color="#4c9c83"
                  name="Newsletters"
                  count="14 mails"
                  condition="Contient un lien de désinscription"
                  second="ou expéditeur identifié comme publication"
                />
                {customRules.map((rule) => (
                  <RuleCard
                    key={`${rule.name}-${rule.condition}`}
                    color={rule.color}
                    name={rule.name}
                    count="0 mail"
                    condition={rule.condition}
                    second={rule.action}
                  />
                ))}
              </div>
              <button className="add-rule-button" onClick={() => setRuleModalOpen(true)}>
                <span>+</span>
                Créer une règle
              </button>
              <div className="settings-card">
                <h3>Comportement des tags</h3>
                <Toggle
                  label="Autoriser Aura à suggérer de nouveaux tags"
                  description="Une confirmation sera toujours demandée."
                />
                <Toggle
                  label="Afficher les tags dans la liste des mails"
                  description="Les couleurs apparaissent sous l’aperçu."
                />
              </div>
            </>
          )}

          {activeTab === "Apparence" && (
            <>
              <SettingsTitle
                title="Apparence"
                description="Adaptez l’interface à votre environnement."
              />
              <div className="settings-card">
                <h3>Disposition de la boîte de réception</h3>
                <p className="layout-setting-description">
                  Choisissez comment vos messages sont présentés. Ce réglage s’applique uniquement à
                  la boîte de réception.
                </p>
                <div className="inbox-layout-options">
                  <button
                    className={inboxLayout === "list" ? "active" : ""}
                    onClick={() => setInboxLayout("list")}
                  >
                    <span className="layout-list-preview">
                      <i />
                      <i />
                      <i />
                    </span>
                    <b>Liste + lecture</b>
                    <small>Vue classique en trois colonnes</small>
                  </button>
                  <button
                    className={inboxLayout === "bento" ? "active" : ""}
                    onClick={() => setInboxLayout("bento")}
                  >
                    <span className="layout-bento-preview">
                      <i />
                      <i />
                      <i />
                    </span>
                    <b>Grille Bento</b>
                    <small>Cartes visuelles et aperçu rapide</small>
                  </button>
                </div>
              </div>
              <div className="settings-card">
                <h3>Thème</h3>
                <div className="theme-options">
                  <button
                    className={theme === "light" ? "active" : ""}
                    onClick={() => setTheme("light")}
                  >
                    <i className="theme-light" />
                    Clair
                  </button>
                  <button
                    className={theme === "dark" ? "active" : ""}
                    onClick={() => setTheme("dark")}
                  >
                    <i className="theme-dark" />
                    Sombre
                  </button>
                  <button
                    className={theme === "system" ? "active" : ""}
                    onClick={() => setTheme("system")}
                  >
                    <i className="theme-auto" />
                    Système
                  </button>
                </div>
              </div>
              <div className="settings-card">
                <h3>Densité de l’interface</h3>
                <div className="segmented-setting">
                  <button
                    className={density === "compact" ? "active" : ""}
                    onClick={() => setDensity("compact")}
                  >
                    Compacte
                  </button>
                  <button
                    className={density === "comfortable" ? "active" : ""}
                    onClick={() => setDensity("comfortable")}
                  >
                    Confortable
                  </button>
                  <button
                    className={density === "spacious" ? "active" : ""}
                    onClick={() => setDensity("spacious")}
                  >
                    Spacieuse
                  </button>
                </div>
                <Toggle
                  label="Animations d’interface"
                  description="Transitions, carte neuronale et triage par swipe."
                  checked={animations}
                  onChange={setAnimations}
                />
                <Toggle
                  label="Aperçu des messages"
                  description="Affiche une ligne de contenu dans la liste."
                  checked={messagePreview}
                  onChange={setMessagePreview}
                />
              </div>
            </>
          )}

          {activeTab === "Notifications" && (
            <>
              <SettingsTitle
                title="Notifications"
                description="Décidez quand AuraMail peut attirer votre attention."
              />
              <div className="settings-card">
                <h3>Notifications de bureau</h3>
                <Toggle
                  label="Nouveaux messages importants"
                  description="Uniquement les messages jugés prioritaires."
                />
                <Toggle
                  label="Rappels d’échéance"
                  description="24 heures puis 1 heure avant l’échéance."
                />
                <Toggle
                  defaultOn={false}
                  label="Newsletters et promotions"
                  description="Désactivé pour préserver votre concentration."
                />
              </div>
              <div className="settings-card">
                <h3>Mode concentration</h3>
                <Toggle
                  label="Pause intelligente"
                  description="Suspend les alertes entre 19:00 et 08:30."
                />
                <div className="quiet-hours">
                  <span>
                    De <b>19:00</b>
                  </span>
                  <span>
                    à <b>08:30</b>
                  </span>
                  <span>Lun — Ven</span>
                </div>
              </div>
            </>
          )}

          {activeTab === "Confidentialité" && (
            <>
              <SettingsTitle
                title="Confidentialité"
                description="Contrôlez vos données, la sécurité et les intégrations."
              />
              <div className="settings-card security-score">
                <span>
                  <Icon name="check" size={20} />
                </span>
                <div>
                  <b>Protection renforcée</b>
                  <p>Tous les contrôles recommandés sont actifs.</p>
                </div>
                <strong>100%</strong>
              </div>
              <div className="settings-card">
                <h3>Confidentialité des messages</h3>
                <Toggle
                  label="Bloquer les pixels de suivi"
                  description="Empêche les expéditeurs de savoir quand vous ouvrez un mail."
                />
                <Toggle
                  label="Charger les images distantes en privé"
                  description="Les images passent par un relais sécurisé."
                />
                <Toggle
                  label="Analyse IA privée"
                  description="Le contenu n’est jamais utilisé pour entraîner un modèle public."
                />
              </div>
              <div className="settings-card danger-zone">
                <h3>Données Aura</h3>
                <p>
                  Exportez ou supprimez l’historique utilisé pour personnaliser vos suggestions.
                </p>
                <div>
                  <button>Exporter mes données</button>
                  <button>Réinitialiser Aura</button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      {ruleModalOpen && (
        <div className="rule-modal-backdrop" onMouseDown={() => setRuleModalOpen(false)}>
          <form
            className="rule-modal"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              setCustomRules((rules) => [
                ...rules,
                {
                  name: String(data.get("name")),
                  color: String(data.get("color")),
                  condition: `${String(data.get("field"))} ${String(data.get("operator"))} “${String(data.get("value"))}”`,
                  action: `Alors · ${String(data.get("action"))}`,
                },
              ]);
              setRuleModalOpen(false);
              setSecondCondition(false);
              notify("Règle créée et activée");
            }}
          >
            <header>
              <div>
                <span>
                  <Icon name="bolt" size={17} />
                </span>
                <div>
                  <b>Créer une règle</b>
                  <small>Organisez automatiquement vos nouveaux messages.</small>
                </div>
              </div>
              <button type="button" onClick={() => setRuleModalOpen(false)} aria-label="Fermer">
                <Icon name="close" size={18} />
              </button>
            </header>

            <div className="rule-modal-body">
              <div className="rule-form-section">
                <span className="rule-form-step">1</span>
                <div>
                  <h3>Nom et apparence</h3>
                  <p>Cette règle apparaîtra comme un tag dans la barre latérale.</p>
                  <div className="rule-name-row">
                    <label>
                      <span>Nom de la règle</span>
                      <input required name="name" autoFocus placeholder="Ex. Factures clients" />
                    </label>
                    <label className="rule-color-field">
                      <span>Couleur</span>
                      <input name="color" type="color" defaultValue="#7161d0" />
                    </label>
                  </div>
                </div>
              </div>

              <div className="rule-form-section">
                <span className="rule-form-step">2</span>
                <div>
                  <h3>Conditions</h3>
                  <p>La règle s’applique quand le message correspond aux critères.</p>
                  <div className="rule-condition">
                    <span>Si</span>
                    <select name="field" defaultValue="L’expéditeur">
                      <option>L’expéditeur</option>
                      <option>L’objet</option>
                      <option>Le contenu</option>
                      <option>Le destinataire</option>
                      <option>La pièce jointe</option>
                    </select>
                    <select name="operator" defaultValue="contient">
                      <option>contient</option>
                      <option>est exactement</option>
                      <option>commence par</option>
                      <option>finit par</option>
                      <option>ne contient pas</option>
                    </select>
                    <input required name="value" placeholder="Valeur…" />
                  </div>
                  {secondCondition && (
                    <div className="rule-condition secondary">
                      <select defaultValue="Et">
                        <option>Et</option>
                        <option>Ou</option>
                      </select>
                      <select defaultValue="L’objet">
                        <option>L’expéditeur</option>
                        <option>L’objet</option>
                        <option>Le contenu</option>
                      </select>
                      <select defaultValue="contient">
                        <option>contient</option>
                        <option>est exactement</option>
                        <option>ne contient pas</option>
                      </select>
                      <input placeholder="Valeur…" />
                      <button
                        type="button"
                        onClick={() => setSecondCondition(false)}
                        aria-label="Retirer la condition"
                      >
                        <Icon name="close" size={14} />
                      </button>
                    </div>
                  )}
                  {!secondCondition && (
                    <button
                      type="button"
                      className="add-condition-button"
                      onClick={() => setSecondCondition(true)}
                    >
                      + Ajouter une condition
                    </button>
                  )}
                </div>
              </div>

              <div className="rule-form-section">
                <span className="rule-form-step">3</span>
                <div>
                  <h3>Action automatique</h3>
                  <p>Choisissez ce qu’AuraMail doit faire avec les messages correspondants.</p>
                  <div className="rule-action-row">
                    <span>Alors</span>
                    <select name="action" defaultValue="Ajouter le tag">
                      <option>Ajouter le tag</option>
                      <option>Marquer comme important</option>
                      <option>Archiver le message</option>
                      <option>Mettre en attente</option>
                      <option>Transférer vers…</option>
                    </select>
                    <div className="rule-tag-preview">
                      <i />
                      Le tag créé
                    </div>
                  </div>
                </div>
              </div>

              <label className="rule-existing-toggle">
                <input type="checkbox" />
                <span>
                  <b>Appliquer également aux messages existants</b>
                  <small>Aura analysera les messages des 30 derniers jours.</small>
                </span>
              </label>
            </div>

            <footer>
              <button type="button" onClick={() => setRuleModalOpen(false)}>
                Annuler
              </button>
              <button type="submit">
                <Icon name="check" size={15} />
                Créer et activer
              </button>
            </footer>
          </form>
        </div>
      )}
      {accountConnectionOpen && (
        <AccountConnectionModal
          onClose={() => setAccountConnectionOpen(false)}
          onConnected={() => {
            setAccountConnectionOpen(false);
            if (!aiProvider) {
              setAiFirstRunOpen(true);
            } else {
              notify("Nouveau compte connecté");
            }
          }}
        />
      )}
      {aiProviderModal && (
        <AIProviderModal
          provider={aiProviderModal}
          active={aiProvider === aiProviderModal}
          onClose={() => setAiProviderModal(null)}
          onSave={() => {
            setAiProvider(aiProviderModal);
            setAiProviderModal(null);
            notify("Fournisseur IA configuré et activé");
          }}
        />
      )}
      {aiFirstRunOpen && (
        <AIProviderFirstRun
          onSkip={() => {
            setAiFirstRunOpen(false);
            notify("Compte connecté — fournisseur IA à configurer plus tard");
          }}
          onComplete={(provider) => {
            setAiProvider(provider);
            setAiFirstRunOpen(false);
            notify("Compte et fournisseur IA configurés");
          }}
        />
      )}
    </section>
  );
}

