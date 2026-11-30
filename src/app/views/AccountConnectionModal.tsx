import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import {
  type ConnectedAccount,
  GoogleLogo,
  Icon,
  MicrosoftLogo,
  auraMailDark,
} from "../shared";

type OAuthErrorPayload = {
  kind: string;
  message: string;
  hint?: string | null;
};

function formatOAuthError(err: unknown): OAuthErrorPayload {
  if (err && typeof err === "object" && "message" in err && "kind" in err) {
    return err as OAuthErrorPayload;
  }
  if (err instanceof Error) {
    return { kind: "unknown", message: err.message };
  }
  return { kind: "unknown", message: String(err) };
}

type OAuthConfigStatus = {
  googleConfigured: boolean;
  googleClientId?: string | null;
  googleSourcePath?: string | null;
  googleCustomConfigured?: boolean;
  googleHasSecret?: boolean;
  googleSource?: string;
  microsoftClientId: string;
  microsoftCustomConfigured: boolean;
};

export default function AccountConnectionModal({
  savedAccounts = [],
  activeAccountId = "",
  onSelectSavedAccount,
  onRemoveSavedAccount,
  onClose,
  onConnected,
}: {
  savedAccounts?: ConnectedAccount[];
  activeAccountId?: string;
  onSelectSavedAccount?: (id: string) => void;
  onRemoveSavedAccount?: (id: string) => void;
  onClose: () => void;
  onConnected: (connectedAccountId?: string) => void;
}) {
  const { t } = useI18n();
  const [provider, setProvider] = useState<"google" | "microsoft" | "imap" | null>(null);
  const [status, setStatus] = useState<"form" | "connecting" | "success">("form");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [imapHost, setImapHost] = useState("imap.gmail.com");
  const [imapPort, setImapPort] = useState("993");
  const [smtpHost, setSmtpHost] = useState("smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState("465");
  const [security, setSecurity] = useState("ssl");
  const [errorMsg, setErrorMsg] = useState("");
  const [errorHint, setErrorHint] = useState("");
  const [connectingOAuth, setConnectingOAuth] = useState(false);
  const cancelledRef = useRef(false);
  const [oauthStatus, setOauthStatus] = useState<OAuthConfigStatus | null>(null);
  const [oauthPanelOpen, setOauthPanelOpen] = useState(false);
  const [googleClientIdInput, setGoogleClientIdInput] = useState("");
  const [googleClientSecretInput, setGoogleClientSecretInput] = useState("");
  const [msClientIdInput, setMsClientIdInput] = useState("");
  const [oauthConfigMsg, setOauthConfigMsg] = useState("");
  const [savingOauthCfg, setSavingOauthCfg] = useState(false);

  const refreshOAuthStatus = useCallback(async () => {
    try {
      const res = await invoke<OAuthConfigStatus>("get_oauth_config_status");
      setOauthStatus(res);
      if (res.googleCustomConfigured && res.googleClientId) {
        setGoogleClientIdInput(res.googleClientId);
      }
      if (res.microsoftClientId) setMsClientIdInput(res.microsoftClientId);
    } catch {
      // ignore in non-Tauri preview
    }
  }, []);

  useEffect(() => {
    void refreshOAuthStatus();
  }, [refreshOAuthStatus]);

  useEffect(() => {
    return () => {
      void invoke("cancel_oauth_flow").catch(() => {});
    };
  }, []);

  const cancelOAuth = async () => {
    cancelledRef.current = true;
    try {
      await invoke<boolean>("cancel_oauth_flow");
    } catch {
      // ignore in non-Tauri preview
    }
  };

  const handleClose = () => {
    if (status === "connecting" && connectingOAuth) {
      void cancelOAuth();
    }
    onClose();
  };

  const handleGoogleJsonUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setOauthConfigMsg("");
    setErrorMsg("");
    try {
      const text = await file.text();
      setSavingOauthCfg(true);
      const updated = await invoke<OAuthConfigStatus>("save_google_oauth_config", {
        clientId: null,
        clientSecret: null,
        rawJson: text,
      });
      setOauthStatus(updated);
      if (updated.googleClientId) setGoogleClientIdInput(updated.googleClientId);
      setGoogleClientSecretInput("");
      setOauthPanelOpen(false);
      setOauthConfigMsg(t("views.account.jsonSaved"));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingOauthCfg(false);
      e.target.value = "";
    }
  };

  const handleSaveGoogleManual = async () => {
    setOauthConfigMsg("");
    setErrorMsg("");
    if (!googleClientIdInput.trim() || !googleClientSecretInput.trim()) {
      setErrorMsg(t("views.account.googleMissingCreds"));
      return;
    }
    try {
      setSavingOauthCfg(true);
      const updated = await invoke<OAuthConfigStatus>("save_google_oauth_config", {
        clientId: googleClientIdInput.trim(),
        clientSecret: googleClientSecretInput.trim(),
        rawJson: null,
      });
      setOauthStatus(updated);
      setOauthPanelOpen(false);
      setOauthConfigMsg(t("views.account.googleSaved"));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingOauthCfg(false);
    }
  };

  const handleSaveMicrosoftClientId = async () => {
    setOauthConfigMsg("");
    setErrorMsg("");
    try {
      setSavingOauthCfg(true);
      const updated = await invoke<OAuthConfigStatus>("save_microsoft_oauth_config", {
        clientId: msClientIdInput.trim(),
      });
      setOauthStatus(updated);
      setMsClientIdInput(updated.microsoftClientId);
      setOauthConfigMsg(
        updated.microsoftCustomConfigured
          ? t("views.account.azureSaved")
          : t("views.account.azureReset"),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingOauthCfg(false);
    }
  };

  const connect = async (event: FormEvent) => {
    event.preventDefault();
    if (!provider) return;
    setErrorMsg("");
    setErrorHint("");
    setOauthConfigMsg("");
    cancelledRef.current = false;
    setStatus("connecting");
    try {
      if (provider === "google" || provider === "microsoft") {
        setConnectingOAuth(true);
        try {
          if (
            provider === "google" &&
            googleClientIdInput.trim() &&
            googleClientSecretInput.trim()
          ) {
            const updated = await invoke<OAuthConfigStatus>("save_google_oauth_config", {
              clientId: googleClientIdInput.trim(),
              clientSecret: googleClientSecretInput.trim(),
              rawJson: null,
            });
            setOauthStatus(updated);
          } else if (
            provider === "microsoft" &&
            msClientIdInput.trim() &&
            msClientIdInput.trim() !== oauthStatus?.microsoftClientId
          ) {
            const updated = await invoke<OAuthConfigStatus>("save_microsoft_oauth_config", {
              clientId: msClientIdInput.trim(),
            });
            setOauthStatus(updated);
          }

          const res = await invoke<{
            email: string;
            name?: string;
            provider: string;
            accessToken: string;
          }>("gmail_start_oauth_flow", {
            providerName: provider,
            clientId:
              provider === "microsoft" && msClientIdInput.trim()
                ? msClientIdInput.trim()
                : provider === "google" &&
                    googleClientIdInput.trim() &&
                    googleClientSecretInput.trim()
                  ? googleClientIdInput.trim()
                  : null,
            clientSecret:
              provider === "google" &&
              googleClientIdInput.trim() &&
              googleClientSecretInput.trim()
                ? googleClientSecretInput.trim()
                : null,
          });

          const resolvedEmail = (res.email || email).trim();
          if (!resolvedEmail) {
            throw new Error(t("views.account.emailResolveError"));
          }

          const isGmail = provider === "google";
          const saved = await invoke<ConnectedAccount>("save_custom_mailbox", {
            config: {
              provider,
              email: resolvedEmail,
              displayName: res.name || resolvedEmail.split("@")[0],
              imapHost: isGmail ? "imap.gmail.com" : "outlook.office365.com",
              imapPort: "993",
              smtpHost: isGmail ? "smtp.gmail.com" : "smtp.office365.com",
              smtpPort: isGmail ? "465" : "587",
              username: resolvedEmail,
              security: "ssl",
            },
            password: `xoauth2:${res.accessToken}`,
          });
          setStatus("success");
          onConnected(saved?.id);
        } finally {
          setConnectingOAuth(false);
        }
      } else {
        const saved = await invoke<ConnectedAccount>("save_custom_mailbox", {
          config: {
            provider: "imap",
            email: email.trim(),
            displayName: email.trim().split("@")[0],
            imapHost: imapHost.trim() || "imap.gmail.com",
            imapPort: imapPort.trim() || "993",
            smtpHost: smtpHost.trim() || "smtp.gmail.com",
            smtpPort: smtpPort.trim() || "465",
            username: username.trim() || email.trim(),
            security,
          },
          password: password.replace(/\s+/g, ""),
        });
        setStatus("success");
        onConnected(saved?.id);
      }
    } catch (err) {
      const e = formatOAuthError(err);
      setStatus("form");
      if (e.kind === "cancelled" || cancelledRef.current) {
        setErrorMsg("");
        setOauthConfigMsg(t("views.account.cancelled"));
      } else {
        setErrorMsg(e.message);
        setErrorHint(e.hint ?? "");
        if (e.kind === "missing_client_secret" && provider === "google") {
          setOauthPanelOpen(true);
        }
      }
    }
  };

  return (
    <div className="account-connect-backdrop" onMouseDown={handleClose}>
      <section className="account-connect-modal" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div>
            <img src={auraMailDark} alt="" />
            <span>
              <b>{t("views.account.title")}</b>
              <small>
                {provider ? t("views.account.subtitleSetup") : t("views.account.subtitleAdd")}
              </small>
            </span>
          </div>
          <button onClick={handleClose} aria-label={t("views.account.closeAria")}>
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
            <h2>
              {connectingOAuth
                ? t("views.account.connectingBrowser")
                : t("views.account.connectingSecure")}
            </h2>
            <p>
              {connectingOAuth
                ? t("views.account.connectingBrowserDesc", {
                    provider: provider === "google" ? "Google" : "Microsoft",
                  })
                : t("views.account.connectingVerifyDesc")}
            </p>
            <div className="connection-steps">
              <span className="done">
                <Icon name="check" size={12} />
                {connectingOAuth ? t("views.account.stepOpening") : t("views.account.stepVerified")}
              </span>
              <span>
                <i />
                {connectingOAuth ? t("views.account.stepAuth") : t("views.account.stepServer")}
              </span>
              <span>
                <i />
                {t("views.account.stepPreparing")}
              </span>
            </div>
            {connectingOAuth && (
              <>
                <button
                  type="button"
                  className="aura-btn-secondary"
                  onClick={() => void cancelOAuth()}
                  style={{ marginTop: 16 }}
                >
                  {t("views.account.cancelConnection")}
                </button>
                <small style={{ display: "block", marginTop: 8, fontSize: 11, color: "#6b6475" }}>
                  {t("views.account.tabClosedHint")}
                </small>
              </>
            )}
          </div>
        ) : status === "success" ? (
          <div className="account-success">
            <span>
              <Icon name="check" size={26} />
            </span>
            <h2>{t("views.account.successTitle")}</h2>
            <p>{t("views.account.successDesc")}</p>
            <div className="connected-summary">
              <Icon name="mail" size={17} />
              <div>
                <b>{t("views.account.newAccount")}</b>
                <small>{t("views.account.initialSync")}</small>
              </div>
              <i />
            </div>
            <button onClick={() => onConnected()}>{t("views.account.openMailbox")}</button>
          </div>
        ) : !provider ? (
          <div className="provider-selection">
            {savedAccounts.length > 0 && (
              <div style={{ marginBottom: 14 }}>
                <small
                  style={{
                    display: "block",
                    fontSize: 10,
                    fontWeight: 600,
                    color: "#7c7585",
                    marginBottom: 6,
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  {t("views.account.savedAccounts")}
                </small>
                {savedAccounts.map((acc) => (
                  <div
                    key={acc.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "9px 11px",
                      marginBottom: 6,
                      borderRadius: 10,
                      border: "1px solid #dfdbe6",
                      background: "#faf9fc",
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                      <b style={{ display: "block", fontSize: 12, color: "#2b2733" }}>
                        {acc.displayName || acc.email}
                      </b>
                      <small style={{ fontSize: 10, color: "#7b7485" }}>{acc.email}</small>
                    </div>
                    {onSelectSavedAccount && (
                      <button
                        type="button"
                        className="aura-btn-primary"
                        style={{ padding: "6px 12px", fontSize: 11 }}
                        onClick={() => onSelectSavedAccount(acc.id)}
                      >
                        {activeAccountId === acc.id ? t("views.account.active") : t("views.account.open")}
                      </button>
                    )}
                    {onRemoveSavedAccount && (
                      <button
                        type="button"
                        className="aura-btn-secondary"
                        style={{ padding: "6px 10px", fontSize: 11, color: "#cf3636" }}
                        onClick={() => onRemoveSavedAccount(acc.id)}
                      >
                        {t("views.account.remove")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="provider-intro">
              <span>
                <Icon name="mail" size={20} />
              </span>
              <div>
                <h2>{t("views.account.chooseProvider")}</h2>
                <p>{t("views.account.privacyNote")}</p>
              </div>
            </div>
            <button className="provider-choice google" onClick={() => setProvider("google")}>
              <span>
                <GoogleLogo />
              </span>
              <div>
                <b>{t("views.account.continueGoogle")}</b>
                <small>{t("views.account.googleSub")}</small>
              </div>
              <Icon name="arrowLeft" size={16} />
            </button>
            <button className="provider-choice microsoft" onClick={() => setProvider("microsoft")}>
              <span>
                <MicrosoftLogo />
              </span>
              <div>
                <b>{t("views.account.continueMicrosoft")}</b>
                <small>{t("views.account.microsoftSub")}</small>
              </div>
              <Icon name="arrowLeft" size={16} />
            </button>
            <div className="provider-divider">
              <i />
              <span>{t("views.account.or")}</span>
              <i />
            </div>
            <button className="provider-choice imap" onClick={() => setProvider("imap")}>
              <span>
                <Icon name="settings" size={18} />
              </span>
              <div>
                <b>{t("views.account.imapClassic")}</b>
                <small>{t("views.account.imapSub")}</small>
              </div>
              <Icon name="arrowLeft" size={16} />
            </button>
            <div className="connection-privacy">
              <Icon name="check" size={14} />
              <p>{t("views.account.encryptedNote")}</p>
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
              {t("views.account.changeProvider")}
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
                      : t("views.account.imapSetupTitle")}
                </h2>
                <p>
                  {provider === "imap"
                    ? t("views.account.imapSetupDesc")
                    : t("views.account.oauthRedirectDesc")}
                </p>
              </div>
            </div>

            {provider === "imap" ? (
              <>
                {errorMsg && (
                  <p style={{ color: "#d94f4f", fontSize: 12, margin: "0 0 10px" }}>{errorMsg}</p>
                )}
                {errorHint && (
                  <p style={{ color: "#6b6475", fontSize: 11, margin: "-6px 0 10px" }}>{errorHint}</p>
                )}
                <div className="provider-form-grid">
                  <label className="full">
                    <span>{t("views.account.emailLabel")}</span>
                    <input
                      required
                      autoFocus
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t("views.account.emailPlaceholder")}
                    />
                  </label>
                  <label className="full">
                    <span>{t("views.account.passwordLabel")}</span>
                    <input
                      required
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t("views.account.passwordPlaceholder")}
                    />
                  </label>
                  <label className="full">
                    <span>{t("views.account.usernameLabel")}</span>
                    <input
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={t("views.account.usernamePlaceholder")}
                    />
                  </label>
                </div>
                <button
                  type="button"
                  className="advanced-server-toggle"
                  onClick={() => setShowAdvanced((value) => !value)}
                >
                  {t("views.account.serverSettings")}
                  <Icon name="chevronDown" size={14} />
                </button>
                {showAdvanced && (
                  <div className="server-settings">
                    <div>
                      <b>{t("views.account.incomingServer")}</b>
                      <span>IMAP</span>
                    </div>
                    <div className="server-fields">
                      <label>
                        <span>{t("views.account.server")}</span>
                        <input
                          required
                          value={imapHost}
                          onChange={(e) => setImapHost(e.target.value)}
                          placeholder={t("views.account.imapHostPlaceholder")}
                        />
                      </label>
                      <label className="port">
                        <span>{t("views.account.port")}</span>
                        <input value={imapPort} onChange={(e) => setImapPort(e.target.value)} />
                      </label>
                      <label>
                        <span>{t("views.account.security")}</span>
                        <select value={security} onChange={(e) => setSecurity(e.target.value)}>
                          <option value="ssl">SSL / TLS</option>
                          <option value="starttls">STARTTLS</option>
                          <option value="none">{t("views.account.securityNone")}</option>
                        </select>
                      </label>
                    </div>
                    <div>
                      <b>{t("views.account.outgoingServer")}</b>
                      <span>SMTP</span>
                    </div>
                    <div className="server-fields">
                      <label>
                        <span>{t("views.account.server")}</span>
                        <input
                          required
                          value={smtpHost}
                          onChange={(e) => setSmtpHost(e.target.value)}
                          placeholder={t("views.account.smtpHostPlaceholder")}
                        />
                      </label>
                      <label className="port">
                        <span>{t("views.account.port")}</span>
                        <input value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} />
                      </label>
                      <label>
                        <span>{t("views.account.security")}</span>
                        <select value={security} onChange={(e) => setSecurity(e.target.value)}>
                          <option value="ssl">SSL / TLS</option>
                          <option value="starttls">STARTTLS</option>
                          <option value="none">{t("views.account.securityNone")}</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="oauth-account">
                {errorMsg && (
                  <p style={{ color: "#d94f4f", fontSize: 12, margin: "0 0 10px" }}>{errorMsg}</p>
                )}
                {errorHint && (
                  <p style={{ color: "#6b6475", fontSize: 11, margin: "-6px 0 10px" }}>{errorHint}</p>
                )}
                {oauthConfigMsg && (
                  <p style={{ color: "#167f69", fontSize: 11, margin: "0 0 10px", fontWeight: 500 }}>
                    {oauthConfigMsg}
                  </p>
                )}
                <label>
                  <span>{t("views.account.oauthEmailOptional")}</span>
                  <input
                    autoFocus
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={
                      provider === "google"
                        ? t("views.account.oauthEmailPlaceholderGoogle")
                        : t("views.account.oauthEmailPlaceholderMs")
                    }
                  />
                </label>

                {provider === "google" && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: "10px 12px",
                      borderRadius: 10,
                      border: "1px solid #dfdbe6",
                      background: "#faf9fc",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <span style={{ fontSize: 11, fontWeight: 600, color: "#3b3545" }}>
                        {oauthStatus?.googleCustomConfigured
                          ? t("views.account.googleCustomDetected")
                          : t("views.account.googleBuiltin")}
                      </span>
                      <button
                        type="button"
                        onClick={() => setOauthPanelOpen((v) => !v)}
                        style={{
                          fontSize: 10,
                          fontWeight: 600,
                          color: "#6e5fd0",
                          background: "transparent",
                          border: 0,
                          cursor: "pointer",
                        }}
                      >
                        {oauthPanelOpen ? t("views.account.hide") : t("views.account.useOwnClient")}
                      </button>
                    </div>
                    {oauthStatus?.googleCustomConfigured && oauthStatus?.googleSourcePath && !oauthPanelOpen && (
                      <small style={{ display: "block", fontSize: 10, color: "#167f69", marginTop: 3 }}>
                        {t("views.account.clientSecretReady", {
                          file: oauthStatus.googleSourcePath.split("/").pop() || "",
                        })}
                      </small>
                    )}
                    <p style={{ margin: "6px 0 0", fontSize: 10.5, lineHeight: 1.45, color: "#6b6475" }}>
                      {t("views.account.googleUnverifiedPrefix")}
                      <strong>{t("views.account.googleUnverifiedStrong")}</strong>
                      {t("views.account.googleUnverifiedSuffix")}
                    </p>

                    {oauthPanelOpen && (
                      <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                        <label
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 6,
                            padding: "7px 10px",
                            borderRadius: 8,
                            border: "1px dashed #b9b1ca",
                            background: "#ffffff",
                            fontSize: 11,
                            fontWeight: 600,
                            color: "#524966",
                            cursor: "pointer",
                          }}
                        >
                          <Icon name="paperclip" size={13} />
                          {t("views.account.importClientSecret")}
                          <input
                            type="file"
                            accept=".json,application/json"
                            style={{ display: "none" }}
                            onChange={(e) => void handleGoogleJsonUpload(e)}
                          />
                        </label>
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          <input
                            type="text"
                            value={googleClientIdInput}
                            onChange={(e) => setGoogleClientIdInput(e.target.value)}
                            placeholder={t("views.account.googleClientIdPlaceholder")}
                            style={{
                              fontSize: 11,
                              padding: "7px 9px",
                              borderRadius: 7,
                              border: "1px solid #dfdbe6",
                              background: "#fff",
                            }}
                          />
                          <input
                            type="password"
                            value={googleClientSecretInput}
                            onChange={(e) => setGoogleClientSecretInput(e.target.value)}
                            placeholder={t("views.account.googleClientSecretPlaceholder")}
                            style={{
                              fontSize: 11,
                              padding: "7px 9px",
                              borderRadius: 7,
                              border: "1px solid #dfdbe6",
                              background: "#fff",
                            }}
                          />
                          <button
                            type="button"
                            className="aura-btn-secondary"
                            disabled={savingOauthCfg}
                            onClick={() => void handleSaveGoogleManual()}
                            style={{ padding: "6px 10px", fontSize: 11, alignSelf: "flex-end" }}
                          >
                            {savingOauthCfg ? t("views.account.saving") : t("views.account.save")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {provider === "microsoft" && (
                  <div
                    style={{
                      marginTop: 10,
                      padding: "10px 12px",
                      borderRadius: 10,
                      border: "1px solid #dfdbe6",
                      background: "#faf9fc",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        marginBottom: 6,
                      }}
                    >
                      <span style={{ fontSize: 11, fontWeight: 600, color: "#3b3545" }}>
                        {t("views.account.azureClientIdTitle")}
                      </span>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <input
                        type="text"
                        value={msClientIdInput}
                        onChange={(e) => setMsClientIdInput(e.target.value)}
                        placeholder={t("views.account.azureClientIdPlaceholder")}
                        style={{
                          flex: 1,
                          fontSize: 11,
                          padding: "7px 9px",
                          borderRadius: 7,
                          border: "1px solid #dfdbe6",
                          background: "#fff",
                        }}
                      />
                      <button
                        type="button"
                        className="aura-btn-secondary"
                        disabled={savingOauthCfg}
                        onClick={() => void handleSaveMicrosoftClientId()}
                        style={{ padding: "6px 10px", fontSize: 11 }}
                      >
                        {t("views.account.save")}
                      </button>
                    </div>
                  </div>
                )}

                <div className="oauth-permissions">
                  <span>{t("views.account.permissionsTitle")}</span>
                  <div>
                    <Icon name="mail" size={14} />
                    {t("views.account.permReadSend")}
                  </div>
                  <div>
                    <Icon name="users" size={14} />
                    {t("views.account.permContacts")}
                  </div>
                  <div>
                    <Icon name="calendar" size={14} />
                    {t("views.account.permCalendar")}
                  </div>
                </div>
              </div>
            )}

            <footer>
              <button type="button" onClick={onClose}>
                {t("views.account.cancel")}
              </button>
              <button type="submit">
                {provider === "imap" ? t("views.account.testAndConnect") : t("views.account.continue")}
                <Icon name="arrowLeft" size={14} />
              </button>
            </footer>
          </form>
        )}
      </section>
    </div>
  );
}

