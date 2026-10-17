import React, { useState } from "react";
import {
  X,
  Mail,
  Check,
  Loader2,
  Globe,
  AlertCircle,
  Key,
  ExternalLink,
} from "lucide-react";
import { DiscoveredMailConfig, AccountItem } from "../../types";
import { getProviderPreset, detectProviderFromEmail } from "@/utils/mailPresets";

interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAccountAdded?: (account: AccountItem) => void;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  onClose,
  onAccountAdded,
}) => {
  const [providerType, setProviderType] = useState<"google" | "microsoft" | "imap">("google");
  const [loadingProvider, setLoadingProvider] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Formulaire IMAP / SMTP
  const [accountName, setAccountName] = useState("");
  const [emailUser, setEmailUser] = useState("");
  const [password, setPassword] = useState("");
  const [imapHost, setImapHost] = useState("imap.gmail.com");
  const [imapPort, setImapPort] = useState("993");
  const [smtpHost, setSmtpHost] = useState("smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState("465");
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoveredInfo, setDiscoveredInfo] = useState<string | null>(
    "Préréglage Gmail : IMAP imap.gmail.com:993 / SMTP smtp.gmail.com:465"
  );

  if (!isOpen) return null;

  const applyProviderPreset = (type: "google" | "microsoft" | "imap") => {
    setProviderType(type);
    const preset = getProviderPreset(type);
    setImapHost(preset.imapHost);
    setImapPort(preset.imapPort.toString());
    setSmtpHost(preset.smtpHost);
    setSmtpPort(preset.smtpPort.toString());
    setDiscoveredInfo(preset.infoText);
  };

  const handleEmailChange = (val: string) => {
    setEmailUser(val);
    const provider = detectProviderFromEmail(val);
    if (provider === "google") {
      applyProviderPreset("google");
    } else if (provider === "microsoft") {
      applyProviderPreset("microsoft");
    }
  };

  const handleAutoDiscover = async (email: string) => {
    if (!email || !email.includes("@")) return;
    const parts = email.split("@");
    if (parts.length !== 2 || !parts[1].includes(".")) return;

    // Si c'est Gmail ou Outlook, conserver le preset optimisé
    const domain = parts[1].toLowerCase();
    if (domain === "gmail.com" || domain === "googlemail.com") {
      applyProviderPreset("google");
      return;
    }
    if (
      domain === "outlook.com" ||
      domain === "hotmail.com" ||
      domain === "live.com" ||
      domain === "msn.com"
    ) {
      applyProviderPreset("microsoft");
      return;
    }

    setIsDiscovering(true);
    setDiscoveredInfo(null);
    try {
      if (window.__TAURI_INTERNALS__) {
        const { invoke } = await import("@tauri-apps/api/core");
        const res = await invoke<DiscoveredMailConfig>("discover_mail_config", { email });
        if (res) {
          setImapHost(res.imap_host);
          setImapPort(res.imap_port.toString());
          setSmtpHost(res.smtp_host);
          setSmtpPort(res.smtp_port.toString());
          setDiscoveredInfo(
            `Découvert via Mozilla ISPDB : IMAP ${res.imap_host}:${res.imap_port} / SMTP ${res.smtp_host}:${res.smtp_port}`
          );
        }
      } else {
        setImapHost(`imap.${domain}`);
        setSmtpHost(`smtp.${domain}`);
        setDiscoveredInfo(`Serveurs déduits : imap.${domain}:993 et smtp.${domain}:465`);
      }
    } catch (e) {
      console.warn("Échec autoconfig :", e);
    } finally {
      setIsDiscovering(false);
    }
  };

  const handleManualConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailUser || !password) {
      setErrorMsg("Veuillez renseigner votre adresse et mot de passe.");
      return;
    }

    setLoadingProvider("manual");
    setErrorMsg(null);

    const newAccount: AccountItem = {
      id: "acc-" + Date.now(),
      name: accountName || emailUser.split("@")[0],
      email: emailUser,
      provider: providerType === "google" ? "google" : providerType === "microsoft" ? "microsoft" : "imap",
      imap_host: imapHost || ("imap." + emailUser.split("@")[1]),
      imap_port: parseInt(imapPort, 10) || 993,
      smtp_host: smtpHost || ("smtp." + emailUser.split("@")[1]),
      smtp_port: parseInt(smtpPort, 10) || 465,
      auth_type: "password",
    };

    try {
      if (window.__TAURI_INTERNALS__) {
        const { invoke } = await import("@tauri-apps/api/core");
        // 1. Tester la connexion IMAP réelle
        await invoke("test_imap_connection", {
          config: {
            server: newAccount.imap_host,
            port: newAccount.imap_port,
            username: emailUser,
            password_or_token: password,
            use_ssl: newAccount.imap_port === 993,
            is_oauth2: false,
          },
        });

        // 2. Enregistrer le compte dans SQLite et trousseau OS
        await invoke("add_account", {
          account: newAccount,
          password: password,
        });
      } else {
        await new Promise((r) => setTimeout(r, 800));
      }

      setSuccessMsg(`Compte connecté avec succès : ${emailUser}`);
      if (onAccountAdded) onAccountAdded(newAccount);
      setTimeout(() => {
        setSuccessMsg(null);
        onClose();
      }, 1200);
    } catch (err: any) {
      setErrorMsg(`Erreur de connexion IMAP : ${err?.toString() || err}`);
    } finally {
      setLoadingProvider(null);
    }
  };

  const isGmail =
    providerType === "google" ||
    emailUser.toLowerCase().includes("@gmail.") ||
    emailUser.toLowerCase().includes("@googlemail.");

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-lg bg-zen-surface border border-zen-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zen-border bg-zen-elevated/40">
          <div className="flex items-center gap-2">
            <Mail className="w-5 h-5 text-zen-accent" />
            <h2 className="font-semibold text-zen-text text-base">
              Ajouter un compte de messagerie
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-zen-muted hover:text-zen-text hover:bg-zen-hover transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sélecteur de fournisseur en 3 presets */}
        <div className="p-6 pb-2">
          <div className="grid grid-cols-3 gap-2">
            {[
              { id: "google", label: "Google / Gmail", desc: "imap/smtp.gmail.com" },
              { id: "microsoft", label: "Outlook / 365", desc: "office365.com" },
              { id: "imap", label: "Autre (ISPDB)", desc: "Autoconfig Mozilla" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => applyProviderPreset(item.id as any)}
                className={`p-3 rounded-xl border text-left transition flex flex-col gap-0.5 ${
                  providerType === item.id
                    ? "bg-zen-elevated border-zen-accent text-zen-text shadow-sm"
                    : "bg-zen-bg border-zen-border text-zen-muted hover:text-zen-text hover:bg-zen-hover"
                }`}
              >
                <span className="text-xs font-semibold">{item.label}</span>
                <span className="text-[10px] text-zen-subtle">{item.desc}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Formulaire */}
        <div className="px-6 pb-6 text-xs space-y-4 overflow-y-auto flex-1">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/50 text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg ? (
            <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-center space-y-2">
              <Check className="w-8 h-8 text-emerald-400 mx-auto" />
              <div className="text-emerald-300 font-medium">{successMsg}</div>
            </div>
          ) : (
            <form onSubmit={handleManualConnect} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zen-muted mb-1 font-medium">Nom affiché</label>
                  <input
                    type="text"
                    placeholder="Jean Dupont"
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    className="w-full bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent"
                  />
                </div>
                <div>
                  <label className="block text-zen-muted mb-1 font-medium flex items-center justify-between">
                    <span>Adresse email</span>
                    {isDiscovering && (
                      <span className="text-[10px] text-zen-accent flex items-center gap-1 font-normal">
                        <Loader2 className="w-2.5 h-2.5 animate-spin" />
                        ISPDB...
                      </span>
                    )}
                  </label>
                  <input
                    type="email"
                    required
                    placeholder={
                      providerType === "google"
                        ? "mon.adresse@gmail.com"
                        : providerType === "microsoft"
                        ? "mon.adresse@outlook.com"
                        : "adresse@domaine.com"
                    }
                    value={emailUser}
                    onChange={(e) => handleEmailChange(e.target.value)}
                    onBlur={() => handleAutoDiscover(emailUser)}
                    className="w-full bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent"
                  />
                </div>
              </div>

              {discoveredInfo && (
                <div className="p-2.5 rounded-lg bg-zen-bg border border-zen-accent/40 text-[11px] text-zen-accent flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span>{discoveredInfo}</span>
                </div>
              )}

              {/* Guide mot de passe d'application pour Google */}
              {isGmail && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 flex items-start gap-2.5">
                  <Key className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                  <div className="space-y-1">
                    <div className="font-semibold text-amber-300">
                      Mot de passe d'application Gmail requis
                    </div>
                    <p className="text-zen-muted leading-relaxed">
                      Google bloque la connexion avec le mot de passe habituel. Rendez-vous sur{" "}
                      <a
                        href="https://myaccount.google.com/apppasswords"
                        target="_blank"
                        rel="noreferrer"
                        className="text-zen-accent underline inline-flex items-center gap-0.5 font-medium"
                      >
                        <span>myaccount.google.com/apppasswords</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                      , créez un mot de passe (application : <em>AuraMail</em>) et collez les 16 lettres ci-dessous.
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-zen-muted mb-1 font-medium">
                  {isGmail ? "Mot de passe d'application Gmail (16 caractères)" : "Mot de passe"}
                </label>
                <input
                  type="password"
                  required
                  placeholder="••••••••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-zen-muted mb-1">Serveur IMAP entrant</label>
                  <input
                    type="text"
                    required
                    placeholder="imap.domaine.com"
                    value={imapHost}
                    onChange={(e) => setImapHost(e.target.value)}
                    className="w-full bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent font-mono"
                  />
                </div>
                <div>
                  <label className="block text-zen-muted mb-1">Port IMAP (993 SSL)</label>
                  <input
                    type="text"
                    required
                    placeholder="993"
                    value={imapPort}
                    onChange={(e) => setImapPort(e.target.value)}
                    className="w-full bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-zen-muted mb-1">Serveur SMTP sortant</label>
                  <input
                    type="text"
                    required
                    placeholder="smtp.domaine.com"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    className="w-full bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent font-mono"
                  />
                </div>
                <div>
                  <label className="block text-zen-muted mb-1">Port SMTP (465 SSL ou 587)</label>
                  <input
                    type="text"
                    required
                    placeholder="465"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                    className="w-full bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent font-mono"
                  />
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-zen-border">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-zen-muted hover:text-zen-text text-xs"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={!!loadingProvider || !emailUser || !password}
                  className="px-5 py-2.5 rounded-xl bg-zen-accent hover:bg-zen-accentHover text-black font-semibold text-xs flex items-center gap-2 transition disabled:opacity-50 shadow-md"
                >
                  {loadingProvider === "manual" && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>Tester et enregistrer</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
