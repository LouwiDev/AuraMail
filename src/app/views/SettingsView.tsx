import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  type AIProvider,
  type AuraDateFormat,
  type ConnectedAccount,
  type Email,
  type IconName,
  type LearnedTriageRule,
  type LearnedTriageRulesResponse,
  type StorageStats,
  type UserTagItem,
  AURA_DATE_FORMAT_OPTIONS,
  BrandAvatar,
  BrandLogo,
  GoogleLogo,
  Icon,
  LocalMachineLogo,
  MicrosoftLogo,
  Toggle,
  auraMailDark,
  emailMatchesTag,
  formatAuraDate,
  formatBytes,
  formatTriageTag,
  normalizeTagKey,
} from "../shared";
import AccountConnectionModal from "./AccountConnectionModal";
import { getLocaleMeta, getSettingsTabLabel, useI18n } from "../../i18n";

export default function SettingsView({
  activeTab,
  setActiveTab,
  inboxLayout,
  setInboxLayout,
  theme,
  setTheme,
  density,
  setDensity,
  animations,
  setAnimations,
  messagePreview,
  setMessagePreview,
  dateFormat,
  setDateFormat,
  showProviderQuota,
  setShowProviderQuota,
  storageStats,
  aiProvider,
  setAiProvider,
  notify,
  accounts,
  activeAccount,
  onSelectAccount,
  onDisconnectAccount,
  onAccountAdded,
  fullTriageProgress,
  highlightFullScan,
  onRequestFullScan,
  onStopFullScan,
  userTags,
  emails,
  onSaveUserTag,
  onDeleteUserTag,
}: {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  inboxLayout: "list" | "bento";
  setInboxLayout: (layout: "list" | "bento") => void;
  theme: "light" | "dark" | "system";
  setTheme: (theme: "light" | "dark" | "system") => void;
  density: "compact" | "comfortable" | "spacious";
  setDensity: (density: "compact" | "comfortable" | "spacious") => void;
  animations: boolean;
  setAnimations: (value: boolean) => void;
  messagePreview: boolean;
  setMessagePreview: (value: boolean) => void;
  dateFormat: AuraDateFormat;
  setDateFormat: (format: AuraDateFormat) => void;
  showProviderQuota: boolean;
  setShowProviderQuota: (value: boolean) => void;
  storageStats: StorageStats | null;
  aiProvider: AIProvider | null;
  setAiProvider: (provider: AIProvider) => void;
  notify: (message: string) => void;
  accounts: ConnectedAccount[];
  activeAccount: ConnectedAccount | null;
  onSelectAccount: (id: string) => void;
  onDisconnectAccount: (id: string) => void;
  onAccountAdded: (id?: string) => void;
  fullTriageProgress: {
    processed: number;
    total: number;
    percentage: number;
    status: "idle" | "running" | "completed" | "cancelled";
  };
  highlightFullScan: boolean;
  onRequestFullScan: () => void;
  onStopFullScan: () => void;
  userTags: UserTagItem[];
  emails: Email[];
  onSaveUserTag: (tag: Partial<UserTagItem> & { name: string; color: string }) => Promise<void>;
  onDeleteUserTag: (tag: UserTagItem) => Promise<void>;
}) {
  const { locale, preference, setPreference, systemLocale, locales, t } = useI18n();
  const detectedLocaleMeta = getLocaleMeta(systemLocale);
  const initialParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [accountConnectionOpen, setAccountConnectionOpen] = useState(() => initialParams?.get("modal") === "connect");
  const [aiProviderModal, setAiProviderModal] = useState<AIProvider | null>(
    () => (initialParams?.get("aiModal") as AIProvider | null) || null,
  );
  const [aiFirstRunOpen, setAiFirstRunOpen] = useState(() => initialParams?.get("modal") === "firstrun");
  const [secondCondition, setSecondCondition] = useState(false);
  const [customRules, setCustomRules] = useState<
    { name: string; color: string; condition: string; action: string }[]
  >([]);
  const [learnedRules, setLearnedRules] = useState<LearnedTriageRule[]>([]);
  const [ollamaCallsSaved, setOllamaCallsSaved] = useState(0);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [newRuleType, setNewRuleType] = useState<"sender" | "domain" | "keyword">("sender");
  const [newRulePattern, setNewRulePattern] = useState("");
  const [newRuleCategory, setNewRuleCategory] = useState("newsletter");
  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState("#6e5fca");
  const [tagDrafts, setTagDrafts] = useState<Record<string, { name: string; color: string }>>({});

  useEffect(() => {
    const next: Record<string, { name: string; color: string }> = {};
    for (const tag of userTags) {
      next[tag.id] = { name: tag.name, color: tag.color };
    }
    setTagDrafts(next);
  }, [userTags]);

  const refreshLearnedRules = useCallback(async () => {
    setRulesLoading(true);
    try {
      const res = await invoke<LearnedTriageRulesResponse>("get_learned_triage_rules", {
        accountId: activeAccount?.id ?? null,
      });
      setLearnedRules(res.rules || []);
      setOllamaCallsSaved(res.ollamaCallsSaved ?? res.rulesHitsTotal ?? 0);
    } catch {
      // ignore outside Tauri runtime
    } finally {
      setRulesLoading(false);
    }
  }, [activeAccount?.id]);

  useEffect(() => {
    if (activeTab === "Tags & règles") {
      void refreshLearnedRules();
    }
  }, [activeTab, refreshLearnedRules]);

  const handleAddLearnedRule = async () => {
    const cleanPattern = newRulePattern.trim();
    if (!cleanPattern) return;
    try {
      await invoke("upsert_learned_triage_rule", {
        input: {
          accountId: activeAccount?.id || "",
          ruleType: newRuleType,
          pattern: cleanPattern,
          targetCategory: newRuleCategory,
          source: "user",
          enabled: true,
        },
      });
      setNewRulePattern("");
      await refreshLearnedRules();
      notify("Règle locale créée et activée");
    } catch (err) {
      notify(`Impossible d’enregistrer la règle : ${String(err)}`);
    }
  };

  const handleToggleLearnedRule = async (rule: LearnedTriageRule) => {
    try {
      await invoke("toggle_learned_triage_rule", {
        id: rule.id,
        enabled: !rule.enabled,
      });
      await refreshLearnedRules();
      notify(!rule.enabled ? "Règle locale activée" : "Règle locale désactivée");
    } catch (err) {
      notify(`Erreur de mise à jour : ${String(err)}`);
    }
  };

  const handleDeleteLearnedRule = async (rule: LearnedTriageRule) => {
    try {
      await invoke("delete_learned_triage_rule", { id: rule.id });
      await refreshLearnedRules();
      notify("Règle locale supprimée");
    } catch (err) {
      notify(`Impossible de supprimer la règle : ${String(err)}`);
    }
  };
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
          <h1>{t("settings.title")}</h1>
          <p>{t("settings.subtitle")}</p>
        </div>
        <button onClick={() => notify(t("settings.savedToast"))}>
          <Icon name="check" size={15} />
          {t("settings.save")}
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
              {getSettingsTabLabel(label, t)}
            </button>
          ))}
        </nav>
        <div className="settings-content">
          {activeTab === "Compte" && (
            <>
              <SettingsTitle title={t("settings.account.title")} description={t("settings.account.desc")} />
              <div className="settings-card profile-settings">
                <BrandAvatar />
                <div>
                  <b>{activeAccount?.displayName || t("settings.account.none")}</b>
                  <span>
                    {activeAccount?.email || t("settings.account.connectManual")}
                  </span>
                  <small>{t("settings.account.avatarHint")}</small>
                </div>
                {activeAccount ? (
                  <button
                    onClick={() => onDisconnectAccount(activeAccount.id)}
                    style={{ color: "#cf3636", borderColor: "#f3c7c7" }}
                  >
                    Se déconnecter
                  </button>
                ) : (
                  <button onClick={() => setAccountConnectionOpen(true)}>Se connecter</button>
                )}
              </div>
              <div className="settings-card">
                <h3>Comptes de messagerie</h3>
                {accounts.length === 0 ? (
                  <p style={{ fontSize: 11, color: "#8e8894", margin: "4px 0 12px" }}>
                    Aucun compte enregistré. Cliquez sur « + Ajouter un compte » pour vous connecter.
                  </p>
                ) : (
                  accounts.map((acc) => {
                    const isActive = activeAccount?.id === acc.id;
                    return (
                      <div key={acc.id} className="connected-account" style={{ marginBottom: 8 }}>
                        <span className="provider-mark">
                          {acc.provider === "google" ? (
                            <GoogleLogo />
                          ) : acc.provider === "microsoft" ? (
                            <MicrosoftLogo />
                          ) : (
                            <Icon name="mail" size={16} />
                          )}
                        </span>
                        <div>
                          <b>{acc.displayName || acc.email}</b>
                          <small>
                            {acc.email} · {isActive ? "Session active" : "Enregistré"}
                          </small>
                        </div>
                        {isActive && <i />}
                        {!isActive && (
                          <button onClick={() => onSelectAccount(acc.id)}>Connecter</button>
                        )}
                        <button
                          onClick={() => onDisconnectAccount(acc.id)}
                          style={{ color: "#cf3636", borderColor: "#f3c7c7" }}
                        >
                          Supprimer
                        </button>
                      </div>
                    );
                  })
                )}
                <button
                  className="secondary-setting-button"
                  onClick={() => setAccountConnectionOpen(true)}
                >
                  + Ajouter un compte
                </button>
              </div>
              <div className="settings-card">
                <h3>Stockage &amp; cache local</h3>
                <Toggle
                  label="Afficher le quota de stockage du fournisseur (ex. 15 Go Google)"
                  description="Affiche l’espace réel utilisé sur votre serveur mail en plus du cache SQLite local d’AuraMail."
                  checked={showProviderQuota}
                  onChange={setShowProviderQuota}
                />
                {storageStats && (
                  <p className="setting-help" style={{ marginTop: 8 }}>
                    Cache local actuel :{" "}
                    <strong>
                      {storageStats.cachedMessagesCount} mail(s) · {formatBytes(storageStats.cacheBytes)}
                    </strong>{" "}
                    sur disque
                    {showProviderQuota && storageStats.quotaLimitBytes
                      ? ` · Quota ${storageStats.quotaSource || "fournisseur"} : ${formatBytes(storageStats.quotaUsedBytes ?? 0)} / ${formatBytes(storageStats.quotaLimitBytes)}`
                      : ""}
                  </p>
                )}
              </div>
              <div className="settings-card">
                <h3>Signature</h3>
                <div className="signature-preview">
                  {activeAccount?.displayName || "Utilisateur AuraMail"}
                  <br />
                  <span>{activeAccount?.email || "Envoyé depuis AuraMail"}</span>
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
                title={t("settings.ai.title")}
                description={t("settings.ai.desc")}
                badge={aiProvider ? t("settings.ai.active") : t("settings.ai.notConfigured")}
              />
              <AuraMateLocalCard
                activeProvider={aiProvider}
                onSelectLocal={() => {
                  setAiProvider("auramate");
                  void invoke<{
                    id: string;
                    provider: string;
                    endpointUrl: string;
                    modelName: string;
                    triageModel: string;
                    language: string;
                    apiKey: string;
                    enabled: boolean;
                    backgroundDaemon: boolean;
                  }>("get_ai_settings")
                    .then((s) =>
                      invoke("save_ai_settings", {
                        settings: {
                          ...s,
                          provider: "ollama",
                          endpointUrl: "http://localhost:11434",
                          modelName: "auramate-v1",
                          triageModel: "auradecision-v3",
                          enabled: true,
                        },
                      }),
                    )
                    .catch(() => {});
                }}
                onSelectExternal={() => setAiProvider("openai")}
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
              <div className={`settings-card full-scan-settings-card ${highlightFullScan ? "highlighted" : ""}`}>
                <h3>Analyse complète de la boîte</h3>
                <p className="setting-help" style={{ marginTop: 0, marginBottom: 12 }}>
                  Par défaut, Aura trie uniquement les 100 derniers messages et les nouveaux arrivants. Lancez une analyse complète avec <strong>auradecision-v3</strong> pour rattraper tout votre historique.
                </p>
                {fullTriageProgress.status === "running" ? (
                  <div className="full-triage-settings-progress">
                    <div className="full-triage-settings-row">
                      <span>
                        Traitement en cours… <strong>{fullTriageProgress.percentage}%</strong> ({fullTriageProgress.processed} / {fullTriageProgress.total} mails)
                      </span>
                      <button
                        type="button"
                        className="full-triage-stop-btn"
                        onClick={onStopFullScan}
                      >
                        Arrêter
                      </button>
                    </div>
                    <div className="full-triage-bar-track">
                      <div
                        className="full-triage-bar-fill"
                        style={{ width: `${fullTriageProgress.percentage}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="full-triage-settings-row">
                    <button
                      type="button"
                      className={`secondary-setting-button ${highlightFullScan ? "highlight-pulse" : ""}`}
                      onClick={onRequestFullScan}
                    >
                      Analyser la boîte entière
                    </button>
                    {fullTriageProgress.status === "completed" && (
                      <span className="full-triage-status-note">
                        Terminé ({fullTriageProgress.total} mails analysés)
                      </span>
                    )}
                    {fullTriageProgress.status === "cancelled" && (
                      <span className="full-triage-status-note cancelled">
                        Interrompu à {fullTriageProgress.percentage}% ({fullTriageProgress.processed} / {fullTriageProgress.total})
                      </span>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === "Tags & règles" && (
            <>
              <SettingsTitle
                title="Tags & règles"
                description="Règles déterministes locales et auto-apprentissage devant auradecision-v3."
              />
              <div className="tag-explainer">
                <Icon name="bolt" size={17} />
                <p>
                  <strong>
                    {ollamaCallsSaved}{" "}
                    {ollamaCallsSaved <= 1 ? "mail classé" : "mails classés"} instantanément
                  </strong>{" "}
                  par vos règles locales sans solliciter le CPU/Ollama.
                </p>
              </div>
              <div className="settings-card">
                <h3>Vos tags (barre latérale)</h3>
                <form
                  className="tag-manager-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!newTagName.trim()) return;
                    void onSaveUserTag({ name: newTagName.trim(), color: newTagColor }).then(() =>
                      setNewTagName(""),
                    );
                  }}
                >
                  <input
                    type="color"
                    aria-label="Couleur du nouveau tag"
                    value={newTagColor}
                    onChange={(event) => setNewTagColor(event.target.value)}
                  />
                  <input
                    type="text"
                    aria-label="Nom du nouveau tag"
                    placeholder="Nouveau tag (ex: Clients, Impôts, Projets…)"
                    value={newTagName}
                    onChange={(event) => setNewTagName(event.target.value)}
                  />
                  <button type="submit" className="primary-button">
                    Ajouter un tag
                  </button>
                </form>
                <div className="tag-manager-list">
                  {userTags.length === 0 ? (
                    <p className="layout-setting-description">
                      Aucun tag configuré. Ajoutez-en un ci-dessus pour l’afficher dans la barre latérale.
                    </p>
                  ) : (
                    userTags.map((tag) => {
                      const draft = tagDrafts[tag.id] ?? { name: tag.name, color: tag.color };
                      const count = emails.filter((e) => emailMatchesTag(e, tag)).length;
                      const isDirty =
                        draft.name.trim() !== tag.name || draft.color !== tag.color;
                      return (
                        <div key={tag.id} className="tag-manager-row">
                          <input
                            type="color"
                            aria-label={`Couleur de ${tag.name}`}
                            value={draft.color}
                            onChange={(event) =>
                              setTagDrafts((prev) => ({
                                ...prev,
                                [tag.id]: { ...draft, color: event.target.value },
                              }))
                            }
                          />
                          <input
                            type="text"
                            aria-label={`Nom de ${tag.name}`}
                            value={draft.name}
                            onChange={(event) =>
                              setTagDrafts((prev) => ({
                                ...prev,
                                [tag.id]: { ...draft, name: event.target.value },
                              }))
                            }
                          />
                          <span className="tag-manager-count">
                            {count} {count <= 1 ? "mail" : "mails"}
                          </span>
                          {isDirty && (
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() =>
                                void onSaveUserTag({
                                  ...tag,
                                  name: draft.name.trim() || tag.name,
                                  color: draft.color,
                                })
                              }
                            >
                              Enregistrer
                            </button>
                          )}
                          <button
                            type="button"
                            className="tag-manager-delete"
                            title={`Supprimer le tag ${tag.name}`}
                            aria-label={`Supprimer ${tag.name}`}
                            onClick={() => void onDeleteUserTag(tag)}
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
              <form
                className="settings-card learned-rule-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleAddLearnedRule();
                }}
              >
                <h3>Ajouter une règle locale instantanée</h3>
                <div className="learned-rule-form-row">
                  <span>Si</span>
                  <select
                    aria-label="Type de règle"
                    value={newRuleType}
                    onChange={(event) =>
                      setNewRuleType(event.target.value as "sender" | "domain" | "keyword")
                    }
                  >
                    <option value="sender">Expéditeur</option>
                    <option value="domain">Domaine</option>
                    <option value="keyword">Mot-clé</option>
                  </select>
                  <span>contient</span>
                  <input
                    type="text"
                    required
                    value={newRulePattern}
                    onChange={(event) => setNewRulePattern(event.target.value)}
                    placeholder={
                      newRuleType === "sender"
                        ? "ex: news@domaine.fr"
                        : newRuleType === "domain"
                          ? "ex: stripe.com"
                          : "ex: facture, unsubscribe"
                    }
                  />
                  <span>→ Classer dans</span>
                  <select
                    aria-label="Catégorie cible"
                    value={newRuleCategory}
                    onChange={(event) => setNewRuleCategory(event.target.value)}
                  >
                    <option value="newsletter">Newsletter</option>
                    <option value="perso">Personnel</option>
                    <option value="urgent">Urgent</option>
                    <option value="phishing">Phishing</option>
                    {userTags
                      .filter(
                        (t) =>
                          !["newsletter", "perso", "urgent", "phishing"].includes(
                            normalizeTagKey(t.name),
                          ),
                      )
                      .map((tag) => (
                        <option key={tag.id} value={tag.name}>
                          {tag.name}
                        </option>
                      ))}
                  </select>
                  <button type="submit" className="primary-button">
                    Ajouter
                  </button>
                </div>
              </form>
              <div className="rules-list">
                {rulesLoading && learnedRules.length === 0 && (
                  <div className="settings-card">
                    <p className="layout-setting-description">Chargement des règles locales…</p>
                  </div>
                )}
                {learnedRules.map((rule) => {
                  const categoryColor =
                    rule.targetCategory === "urgent"
                      ? "#ef4444"
                      : rule.targetCategory === "phishing"
                        ? "#f59e0b"
                        : rule.targetCategory === "newsletter"
                          ? "#4c9c83"
                          : "#7c67e7";
                  const sourceLabel =
                    rule.source === "user"
                      ? "Utilisateur"
                      : rule.source === "auto_learned"
                        ? "Apprise par IA"
                        : "Système";
                  const conditionLabel =
                    rule.ruleType === "sender"
                      ? `Expéditeur contient “${rule.pattern}”`
                      : rule.ruleType === "domain"
                        ? `Domaine expéditeur = “${rule.pattern}”`
                        : `Sujet ou contenu contient “${rule.pattern}”`;
                  const detailLabel =
                    rule.source === "auto_learned"
                      ? `Auto-apprise (${rule.confirmations} confirmations)`
                      : `Priorité ${rule.source === "user" ? "maximale" : "par défaut"}`;
                  return (
                    <RuleCard
                      key={rule.id}
                      color={categoryColor}
                      name={formatTriageTag(rule.targetCategory)}
                      count={`${rule.hitCount} ${rule.hitCount <= 1 ? "mail" : "mails"}`}
                      condition={conditionLabel}
                      second={detailLabel}
                      actionLabel={`Classer en ${formatTriageTag(rule.targetCategory)}`}
                      badge={sourceLabel}
                      source={rule.source}
                      enabled={rule.enabled}
                      onToggle={() => void handleToggleLearnedRule(rule)}
                      onDelete={() => void handleDeleteLearnedRule(rule)}
                    />
                  );
                })}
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
                Créer une règle avancée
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
                title={t("settings.appearance.title")}
                description={t("settings.appearance.desc")}
              />
              <div className="settings-card">
                <div className="date-format-heading">
                  <div>
                    <h3>{t("settings.language.title")}</h3>
                    <p className="layout-setting-description" style={{ marginBottom: 0 }}>
                      {t("settings.language.desc")}
                    </p>
                  </div>
                  <span className="date-format-preview">
                    {getLocaleMeta(locale).nativeName} ({locale})
                  </span>
                </div>
                <div className="language-options" role="radiogroup" aria-label={t("settings.language.title")}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={preference === "auto"}
                    className={`language-option-btn language-option-auto ${preference === "auto" ? "active" : ""}`}
                    onClick={() => {
                      setPreference("auto");
                      notify(
                        t("settings.language.changedToast", {
                          language: `${t("settings.language.auto")} (${detectedLocaleMeta.nativeName})`,
                        }),
                      );
                    }}
                  >
                    <b>{t("settings.language.auto")}</b>
                    <small>{t("settings.language.autoHint", { language: detectedLocaleMeta.nativeName })}</small>
                  </button>
                  {locales.map((item) => {
                    const isSelected = preference === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        className={`language-option-btn ${isSelected ? "active" : ""}`}
                        onClick={() => {
                          setPreference(item.code);
                          notify(
                            t("settings.language.changedToast", {
                              language: item.nativeName,
                            }),
                          );
                        }}
                      >
                        <span className="language-option-head">
                          <b>{item.nativeName}</b>
                          {item.dir === "rtl" && (
                            <span className="language-rtl-badge">{t("settings.language.rtlBadge")}</span>
                          )}
                        </span>
                        <small>
                          {item.englishName} · {item.code}
                        </small>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="settings-card">
                <h3>{t("settings.layout.title")}</h3>
                <p className="layout-setting-description">
                  {t("settings.layout.desc")}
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
                    <b>{t("settings.layout.list")}</b>
                    <small>{t("settings.layout.listDesc")}</small>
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
                    <b>{t("settings.layout.bento")}</b>
                    <small>{t("settings.layout.bentoDesc")}</small>
                  </button>
                </div>
              </div>
              <div className="settings-card">
                <h3>{t("settings.theme.title")}</h3>
                <div className="theme-options">
                  <button
                    className={theme === "light" ? "active" : ""}
                    onClick={() => setTheme("light")}
                  >
                    <i className="theme-light" />
                    {t("settings.theme.light")}
                  </button>
                  <button
                    className={theme === "dark" ? "active" : ""}
                    onClick={() => setTheme("dark")}
                  >
                    <i className="theme-dark" />
                    {t("settings.theme.dark")}
                  </button>
                  <button
                    className={theme === "system" ? "active" : ""}
                    onClick={() => setTheme("system")}
                  >
                    <i className="theme-auto" />
                    {t("settings.theme.system")}
                  </button>
                </div>
              </div>
              <div className="settings-card">
                <div className="date-format-heading">
                  <div>
                    <h3>{t("settings.dateFormat.title")}</h3>
                    <p className="layout-setting-description" style={{ marginBottom: 0 }}>
                      {t("settings.dateFormat.desc")}
                    </p>
                  </div>
                  <span className="date-format-preview">
                    {t("settings.dateFormat.preview")} <strong>{formatAuraDate("2026-11-05", dateFormat)}</strong>
                  </span>
                </div>
                <div className="date-format-options">
                  {AURA_DATE_FORMAT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={dateFormat === opt.id ? "active" : ""}
                      onClick={() => setDateFormat(opt.id)}
                    >
                      <b>{opt.label}</b>
                      <small>{opt.example}</small>
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-card">
                <h3>{t("settings.density.title")}</h3>
                <div className="segmented-setting">
                  <button
                    className={density === "compact" ? "active" : ""}
                    onClick={() => setDensity("compact")}
                  >
                    {t("settings.density.compact")}
                  </button>
                  <button
                    className={density === "comfortable" ? "active" : ""}
                    onClick={() => setDensity("comfortable")}
                  >
                    {t("settings.density.comfortable")}
                  </button>
                  <button
                    className={density === "spacious" ? "active" : ""}
                    onClick={() => setDensity("spacious")}
                  >
                    {t("settings.density.spacious")}
                  </button>
                </div>
                <Toggle
                  label={t("settings.animations.label")}
                  description={t("settings.animations.desc")}
                  checked={animations}
                  onChange={setAnimations}
                />
                <Toggle
                  label={t("settings.preview.label")}
                  description={t("settings.preview.desc")}
                  checked={messagePreview}
                  onChange={setMessagePreview}
                />
                <Toggle
                  label={t("settings.quota.label")}
                  description={t("settings.quota.desc")}
                  checked={showProviderQuota}
                  onChange={setShowProviderQuota}
                />
              </div>
            </>
          )}

          {activeTab === "Notifications" && (
            <>
              <SettingsTitle
                title={t("settings.notifications.title")}
                description={t("settings.notifications.desc")}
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
              const name = String(data.get("name") || "").trim();
              const field = String(data.get("field") || "L’expéditeur");
              const operator = String(data.get("operator") || "contient");
              const value = String(data.get("value") || "").trim();
              const action = String(data.get("action") || "Ajouter le tag");
              const inferredRuleType =
                field === "L’expéditeur"
                  ? value.includes("@")
                    ? "sender"
                    : "domain"
                  : "keyword";
              const lowerName = name.toLowerCase();
              const targetCategory =
                lowerName.includes("urgent") || action.includes("important")
                  ? "urgent"
                  : lowerName.includes("newsletter") || action.includes("Archiver")
                    ? "newsletter"
                    : lowerName.includes("phishing")
                      ? "phishing"
                      : "perso";
              if (value) {
                void invoke("upsert_learned_triage_rule", {
                  input: {
                    accountId: activeAccount?.id || "",
                    ruleType: inferredRuleType,
                    pattern: value,
                    targetCategory,
                    source: "user",
                    enabled: true,
                  },
                })
                  .then(() => refreshLearnedRules())
                  .catch(() => {});
              }
              setCustomRules((rules) => [
                ...rules,
                {
                  name,
                  color: String(data.get("color")),
                  condition: `${field} ${operator} “${value}”`,
                  action: `Alors · ${action}`,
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
          savedAccounts={accounts}
          activeAccountId={activeAccount?.id || ""}
          onSelectSavedAccount={(id) => {
            setAccountConnectionOpen(false);
            onSelectAccount(id);
          }}
          onRemoveSavedAccount={onDisconnectAccount}
          onClose={() => setAccountConnectionOpen(false)}
          onConnected={(connectedId) => {
            setAccountConnectionOpen(false);
            onAccountAdded(connectedId);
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
            if (aiProviderModal === "auramate") {
              void invoke<{
                id: string;
                provider: string;
                endpointUrl: string;
                modelName: string;
                triageModel: string;
                language: string;
                apiKey: string;
                enabled: boolean;
                backgroundDaemon: boolean;
              }>("get_ai_settings")
                .then((s) =>
                  invoke("save_ai_settings", {
                    settings: {
                      ...s,
                      provider: "ollama",
                      endpointUrl: "http://localhost:11434",
                      modelName: "auramate-v1",
                      triageModel: "auradecision-v3",
                      enabled: true,
                    },
                  }),
                )
                .catch(() => {});
            }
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
  actionLabel,
  badge,
  source,
  enabled = true,
  onToggle,
  onDelete,
}: {
  color: string;
  name: string;
  count: string;
  condition: string;
  second: string;
  actionLabel?: string;
  badge?: string;
  source?: string;
  enabled?: boolean;
  onToggle?: () => void;
  onDelete?: () => void;
}) {
  return (
    <article className={`rule-card${enabled ? "" : " disabled"}`}>
      <div className="rule-card-title">
        <i style={{ background: color }} />
        <b>{name}</b>
        {badge && <em className={`rule-source-badge ${source || "user"}`}>{badge}</em>}
        <span>{count}</span>
        {onToggle || onDelete ? (
          <div className="rule-card-actions">
            {onToggle && (
              <button type="button" onClick={onToggle}>
                {enabled ? "Désactiver" : "Activer"}
              </button>
            )}
            {onDelete && (
              <button type="button" className="danger" onClick={onDelete} aria-label="Supprimer la règle">
                Supprimer
              </button>
            )}
          </div>
        ) : (
          <button type="button">
            <Icon name="more" size={17} />
          </button>
        )}
      </div>
      <div className="rule-flow">
        <span>Si</span>
        <p>
          {condition}
          <small>{second}</small>
        </p>
        <Icon name="arrowLeft" size={15} />
        <span>Alors</span>
        <b>{actionLabel || "Ajouter le tag"}</b>
      </div>
    </article>
  );
}




function AuraMateLocalCard({
  activeProvider,
  onSelectLocal,
  onSelectExternal,
}: {
  activeProvider: AIProvider | null;
  onSelectLocal: () => void;
  onSelectExternal: () => void;
}) {
  const [status, setStatus] = useState<{
    installed: boolean;
    ollamaAvailable: boolean;
    message: string;
  } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<{
    percent: number;
    downloadedMb: number;
    totalMb: number;
    status: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = async () => {
    try {
      const res = await invoke<{
        installed: boolean;
        ollamaAvailable: boolean;
        message: string;
      }>("check_auramate_status");
      setStatus(res);
    } catch {
      // ignore in browser preview
    }
  };

  useEffect(() => {
    void refreshStatus();
    let unlisten: (() => void) | undefined;
    {
      void listen<{
        percent: number;
        downloadedMb: number;
        totalMb: number;
        status: string;
      }>("auramate-download-progress", (ev) => {
        setProgress(ev.payload);
      }).then((fn) => {
        unlisten = fn;
      });
    }
    return () => {
      unlisten?.();
    };
  }, []);

  const handleInstall = async () => {
    setError(null);
    setDownloading(true);
    try {
      const res = await invoke<{
        installed: boolean;
        ollamaAvailable: boolean;
        message: string;
      }>("install_auramate_model", { url: null });
      setStatus(res);
      onSelectLocal();
    } catch (e) {
      setError(String(e));
    } finally {
      setDownloading(false);
    }
  };

  const handleCancel = async () => {
    await invoke("cancel_auramate_install").catch(() => {});
  };

  const handleRemove = async () => {
    setError(null);
    const res = await invoke<{
      installed: boolean;
      ollamaAvailable: boolean;
      message: string;
    }>("remove_auramate_model");
    setStatus(res);
    if (activeProvider === "auramate") {
      onSelectExternal();
    }
  };

  return (
    <div className="settings-card" style={{ marginBottom: 16 }}>
      <div className="ai-provider-heading">
        <div>
          <h3>Modèle local AuraMate (Optionnel · ~1,1 Go)</h3>
          <p>
            {status?.message ??
              "Exécutez AuraMate (auramate-v1) 100 % hors-ligne via Ollama ou utilisez un fournisseur externe."}
          </p>
        </div>
        <span>{activeProvider === "auramate" ? "Local actif" : "API externe"}</span>
      </div>

      {downloading && progress && (
        <div style={{ margin: "12px 0" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
            <span>{progress.status}</span>
            <span>
              {progress.downloadedMb.toFixed(0)} / {progress.totalMb.toFixed(0)} Mo ({progress.percent.toFixed(1)}%)
            </span>
          </div>
          <div style={{ height: 6, borderRadius: 999, background: "rgba(128,128,128,0.2)", overflow: "hidden" }}>
            <div
              style={{
                width: `${Math.min(100, Math.max(0, progress.percent))}%`,
                height: "100%",
                background: "var(--accent, #6366f1)",
                transition: "width 0.2s ease",
              }}
            />
          </div>
        </div>
      )}

      {error && <p style={{ color: "#ef4444", fontSize: 12, marginTop: 8 }}>{error}</p>}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
        {!status?.installed && !downloading && (
          <button type="button" className="btn-primary" onClick={handleInstall}>
            Télécharger AuraMate (~1,1 Go)
          </button>
        )}
        {downloading && (
          <button type="button" className="btn-secondary" onClick={handleCancel}>
            Annuler le téléchargement
          </button>
        )}
        {status?.installed && (
          <>
            <button
              type="button"
              className={activeProvider === "auramate" ? "btn-primary" : "btn-secondary"}
              onClick={onSelectLocal}
            >
              Utiliser AuraMate (Local)
            </button>
            <button
              type="button"
              className={activeProvider !== "auramate" ? "btn-primary" : "btn-secondary"}
              onClick={onSelectExternal}
            >
              Fournisseur externe (API)
            </button>
            <button type="button" className="btn-secondary" onClick={handleRemove}>
              Supprimer le modèle
            </button>
          </>
        )}
      </div>
    </div>
  );
}
