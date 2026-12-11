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
      notify(t("settings.rules.toastCreated"));
    } catch (err) {
      notify(t("settings.rules.toastSaveError", { error: String(err) }));
    }
  };

  const handleToggleLearnedRule = async (rule: LearnedTriageRule) => {
    try {
      await invoke("toggle_learned_triage_rule", {
        id: rule.id,
        enabled: !rule.enabled,
      });
      await refreshLearnedRules();
      notify(
        !rule.enabled
          ? t("settings.rules.toastEnabled")
          : t("settings.rules.toastDisabled"),
      );
    } catch (err) {
      notify(t("settings.rules.toastToggleError", { error: String(err) }));
    }
  };

  const handleDeleteLearnedRule = async (rule: LearnedTriageRule) => {
    try {
      await invoke("delete_learned_triage_rule", { id: rule.id });
      await refreshLearnedRules();
      notify(t("settings.rules.toastDeleted"));
    } catch (err) {
      notify(t("settings.rules.toastDeleteError", { error: String(err) }));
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
                    {t("settings.account.signOut")}
                  </button>
                ) : (
                  <button onClick={() => setAccountConnectionOpen(true)}>
                    {t("settings.account.signIn")}
                  </button>
                )}
              </div>
              <div className="settings-card">
                <h3>{t("settings.account.accountsTitle")}</h3>
                {accounts.length === 0 ? (
                  <p style={{ fontSize: 11, color: "#8e8894", margin: "4px 0 12px" }}>
                    {t("settings.account.accountsEmpty")}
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
                            {acc.email} ·{" "}
                            {isActive
                              ? t("settings.account.sessionActive")
                              : t("settings.account.saved")}
                          </small>
                        </div>
                        {isActive && <i />}
                        {!isActive && (
                          <button onClick={() => onSelectAccount(acc.id)}>
                            {t("settings.account.connect")}
                          </button>
                        )}
                        <button
                          onClick={() => onDisconnectAccount(acc.id)}
                          style={{ color: "#cf3636", borderColor: "#f3c7c7" }}
                        >
                          {t("settings.account.remove")}
                        </button>
                      </div>
                    );
                  })
                )}
                <button
                  className="secondary-setting-button"
                  onClick={() => setAccountConnectionOpen(true)}
                >
                  {t("settings.account.addAccount")}
                </button>
              </div>
              <div className="settings-card">
                <h3>{t("settings.storage.title")}</h3>
                <Toggle
                  label={t("settings.quota.label")}
                  description={t("settings.storage.quotaDesc")}
                  checked={showProviderQuota}
                  onChange={setShowProviderQuota}
                />
                {storageStats && (
                  <p className="setting-help" style={{ marginTop: 8 }}>
                    {t("settings.storage.localCachePrefix")}{" "}
                    <strong>
                      {storageStats.cachedMessagesCount}{" "}
                      {storageStats.cachedMessagesCount <= 1
                        ? t("settings.tags.mailSingular")
                        : t("settings.tags.mailPlural")}{" "}
                      · {formatBytes(storageStats.cacheBytes)}
                    </strong>{" "}
                    {t("settings.storage.onDisk")}
                    {showProviderQuota && storageStats.quotaLimitBytes
                      ? t("settings.storage.quotaLabel", {
                          source: storageStats.quotaSource || t("settings.storage.defaultSource"),
                          used: formatBytes(storageStats.quotaUsedBytes ?? 0),
                          limit: formatBytes(storageStats.quotaLimitBytes),
                        })
                      : ""}
                  </p>
                )}
              </div>
              <div className="settings-card">
                <h3>{t("settings.signature.title")}</h3>
                <div className="signature-preview">
                  {activeAccount?.displayName || t("settings.signature.defaultName")}
                  <br />
                  <span>{activeAccount?.email || t("settings.signature.defaultFooter")}</span>
                </div>
                <Toggle
                  label={t("settings.signature.autoLabel")}
                  description={t("settings.signature.autoDesc")}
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
              <EmbeddedAiEngineCard />
              <LocalModelCard
                title={t("settings.auramateCard.title")}
                defaultDesc={t("settings.auramateCard.defaultDesc")}
                downloadLabel={t("settings.auramateCard.download")}
                badge={
                  aiProvider === "auramate"
                    ? t("settings.auramateCard.localActive")
                    : t("settings.auramateCard.externalApi")
                }
                checkCmd="check_auramate_status"
                installCmd="install_auramate_model"
                cancelCmd="cancel_auramate_install"
                removeCmd="remove_auramate_model"
                progressEvent="auramate-download-progress"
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
                          provider: "embedded",
                          modelName: "auramate-v1",
                          enabled: true,
                        },
                      }),
                    )
                    .catch(() => {});
                }}
                onSelectExternal={() => setAiProvider("openai")}
              />
              <OnnxTriageCard />
              <div className="settings-card ai-provider-settings">
                <div className="ai-provider-heading">
                  <div>
                    <h3>{t("settings.ai.providersTitle")}</h3>
                    <p>{t("settings.ai.providersDesc")}</p>
                  </div>
                  <span>{aiProvider ? t("settings.ai.oneActive") : t("settings.ai.noneActive")}</span>
                </div>
                <div className="ai-provider-grid">
                  {[
                    {
                      id: "auramate" as AIProvider,
                      name: "AuraMate",
                      mark: "A",
                      detail: t("settings.ai.provider.auramateDetail"),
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
                      detail: t("settings.ai.provider.openaiDetail"),
                      tone: "openai",
                    },
                    {
                      id: "local" as AIProvider,
                      name: t("settings.ai.provider.localName"),
                      mark: "L",
                      detail: t("settings.ai.provider.localDetail"),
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
                  <b>{t("settings.ai.learnTitle")}</b>
                  <p>{t("settings.ai.learnDesc")}</p>
                </div>
              </div>
              <div className="settings-card">
                <h3>{t("settings.ai.smartFeaturesTitle")}</h3>
                <Toggle
                  label={t("settings.ai.autoTriageLabel")}
                  description={t("settings.ai.autoTriageDesc")}
                />
                <Toggle
                  label={t("settings.ai.deadlinesLabel")}
                  description={t("settings.ai.deadlinesDesc")}
                />
                <Toggle
                  label={t("settings.ai.suggestedRepliesLabel")}
                  description={t("settings.ai.suggestedRepliesDesc")}
                />
                <Toggle
                  label={t("settings.ai.summariesLabel")}
                  description={t("settings.ai.summariesDesc")}
                />
              </div>
              <div className="settings-card">
                <h3>{t("settings.ai.autonomyTitle")}</h3>
                <div className="segmented-setting">
                  <button>{t("settings.ai.autonomyCautious")}</button>
                  <button className="active">{t("settings.ai.autonomyBalanced")}</button>
                  <button>{t("settings.ai.autonomyProactive")}</button>
                </div>
                <p className="setting-help">{t("settings.ai.autonomyHelp")}</p>
              </div>
              <div className={`settings-card full-scan-settings-card ${highlightFullScan ? "highlighted" : ""}`}>
                <h3>{t("settings.ai.fullScanTitle")}</h3>
                <p className="setting-help" style={{ marginTop: 0, marginBottom: 12 }}>
                  {t("settings.ai.fullScanDescBefore")}
                  <strong>auradecision-v3</strong>
                  {t("settings.ai.fullScanDescAfter")}
                </p>
                {fullTriageProgress.status === "running" ? (
                  <div className="full-triage-settings-progress">
                    <div className="full-triage-settings-row">
                      <span>
                        {t("settings.ai.fullScanRunning")}{" "}
                        <strong>{fullTriageProgress.percentage}%</strong>{" "}
                        {t("settings.ai.fullScanEmailsCount", {
                          processed: fullTriageProgress.processed,
                          total: fullTriageProgress.total,
                        })}
                      </span>
                      <button
                        type="button"
                        className="full-triage-stop-btn"
                        onClick={onStopFullScan}
                      >
                        {t("settings.ai.fullScanStop")}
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
                      {t("settings.ai.fullScanStart")}
                    </button>
                    {fullTriageProgress.status === "completed" && (
                      <span className="full-triage-status-note">
                        {t("settings.ai.fullScanCompleted", {
                          total: fullTriageProgress.total,
                        })}
                      </span>
                    )}
                    {fullTriageProgress.status === "cancelled" && (
                      <span className="full-triage-status-note cancelled">
                        {t("settings.ai.fullScanCancelled", {
                          percentage: fullTriageProgress.percentage,
                          processed: fullTriageProgress.processed,
                          total: fullTriageProgress.total,
                        })}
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
                title={t("settings.tags.title")}
                description={t("settings.tags.desc")}
              />
              <div className="tag-explainer">
                <Icon name="bolt" size={17} />
                <p>
                  <strong>
                    {ollamaCallsSaved}{" "}
                    {ollamaCallsSaved <= 1
                      ? t("settings.tags.classifiedSingular")
                      : t("settings.tags.classifiedPlural")}{" "}
                    {t("settings.tags.instantly")}
                  </strong>{" "}
                  {t("settings.tags.explainerSuffix")}
                </p>
              </div>
              <div className="settings-card">
                <h3>{t("settings.tags.yourTagsTitle")}</h3>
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
                    aria-label={t("settings.tags.newColorAria")}
                    value={newTagColor}
                    onChange={(event) => setNewTagColor(event.target.value)}
                  />
                  <input
                    type="text"
                    aria-label={t("settings.tags.newNameAria")}
                    placeholder={t("settings.tags.newNamePlaceholder")}
                    value={newTagName}
                    onChange={(event) => setNewTagName(event.target.value)}
                  />
                  <button type="submit" className="primary-button">
                    {t("settings.tags.addTag")}
                  </button>
                </form>
                <div className="tag-manager-list">
                  {userTags.length === 0 ? (
                    <p className="layout-setting-description">
                      {t("settings.tags.empty")}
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
                            aria-label={t("settings.tags.colorOfAria", { name: tag.name })}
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
                            aria-label={t("settings.tags.nameOfAria", { name: tag.name })}
                            value={draft.name}
                            onChange={(event) =>
                              setTagDrafts((prev) => ({
                                ...prev,
                                [tag.id]: { ...draft, name: event.target.value },
                              }))
                            }
                          />
                          <span className="tag-manager-count">
                            {count}{" "}
                            {count <= 1
                              ? t("settings.tags.mailSingular")
                              : t("settings.tags.mailPlural")}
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
                              {t("settings.tags.saveTag")}
                            </button>
                          )}
                          <button
                            type="button"
                            className="tag-manager-delete"
                            title={t("settings.tags.deleteTagTitle", { name: tag.name })}
                            aria-label={t("settings.tags.deleteTagAria", { name: tag.name })}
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
                <h3>{t("settings.rules.addInstantTitle")}</h3>
                <div className="learned-rule-form-row">
                  <span>{t("settings.rules.if")}</span>
                  <select
                    aria-label={t("settings.rules.typeAria")}
                    value={newRuleType}
                    onChange={(event) =>
                      setNewRuleType(event.target.value as "sender" | "domain" | "keyword")
                    }
                  >
                    <option value="sender">{t("settings.rules.type.sender")}</option>
                    <option value="domain">{t("settings.rules.type.domain")}</option>
                    <option value="keyword">{t("settings.rules.type.keyword")}</option>
                  </select>
                  <span>{t("settings.rules.contains")}</span>
                  <input
                    type="text"
                    required
                    value={newRulePattern}
                    onChange={(event) => setNewRulePattern(event.target.value)}
                    placeholder={
                      newRuleType === "sender"
                        ? t("settings.rules.placeholder.sender")
                        : newRuleType === "domain"
                          ? t("settings.rules.placeholder.domain")
                          : t("settings.rules.placeholder.keyword")
                    }
                  />
                  <span>{t("settings.rules.classifyInto")}</span>
                  <select
                    aria-label={t("settings.rules.targetAria")}
                    value={newRuleCategory}
                    onChange={(event) => setNewRuleCategory(event.target.value)}
                  >
                    <option value="newsletter">{t("settings.rules.cat.newsletter")}</option>
                    <option value="perso">{t("settings.rules.cat.personal")}</option>
                    <option value="urgent">{t("settings.rules.cat.urgent")}</option>
                    <option value="phishing">{t("settings.rules.cat.phishing")}</option>
                    {userTags
                      .filter(
                        (tagItem) =>
                          !["newsletter", "perso", "urgent", "phishing"].includes(
                            normalizeTagKey(tagItem.name),
                          ),
                      )
                      .map((tag) => (
                        <option key={tag.id} value={tag.name}>
                          {tag.name}
                        </option>
                      ))}
                  </select>
                  <button type="submit" className="primary-button">
                    {t("settings.rules.add")}
                  </button>
                </div>
              </form>
              <div className="rules-list">
                {rulesLoading && learnedRules.length === 0 && (
                  <div className="settings-card">
                    <p className="layout-setting-description">{t("settings.rules.loading")}</p>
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
                      ? t("settings.rules.source.user")
                      : rule.source === "auto_learned"
                        ? t("settings.rules.source.autoLearned")
                        : t("settings.rules.source.system");
                  const conditionLabel =
                    rule.ruleType === "sender"
                      ? t("settings.rules.cond.sender", { pattern: rule.pattern })
                      : rule.ruleType === "domain"
                        ? t("settings.rules.cond.domain", { pattern: rule.pattern })
                        : t("settings.rules.cond.keyword", { pattern: rule.pattern });
                  const detailLabel =
                    rule.source === "auto_learned"
                      ? t("settings.rules.detail.autoLearned", { count: rule.confirmations })
                      : rule.source === "user"
                        ? t("settings.rules.detail.priorityMax")
                        : t("settings.rules.detail.priorityDefault");
                  return (
                    <RuleCard
                      key={rule.id}
                      color={categoryColor}
                      name={formatTriageTag(rule.targetCategory)}
                      count={`${rule.hitCount} ${rule.hitCount <= 1 ? t("settings.tags.mailSingular") : t("settings.tags.mailPlural")}`}
                      condition={conditionLabel}
                      second={detailLabel}
                      actionLabel={t("settings.rules.action.classifyAs", {
                        category: formatTriageTag(rule.targetCategory),
                      })}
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
                    count={`0 ${t("settings.tags.mailSingular")}`}
                    condition={rule.condition}
                    second={rule.action}
                  />
                ))}
              </div>
              <button className="add-rule-button" onClick={() => setRuleModalOpen(true)}>
                <span>+</span>
                {t("settings.rules.createAdvanced")}
              </button>
              <div className="settings-card">
                <h3>{t("settings.tags.behaviorTitle")}</h3>
                <Toggle
                  label={t("settings.tags.suggestLabel")}
                  description={t("settings.tags.suggestDesc")}
                />
                <Toggle
                  label={t("settings.tags.showInListLabel")}
                  description={t("settings.tags.showInListDesc")}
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
                <h3>{t("settings.notifications.desktopTitle")}</h3>
                <Toggle
                  label={t("settings.notifications.importantLabel")}
                  description={t("settings.notifications.importantDesc")}
                />
                <Toggle
                  label={t("settings.notifications.deadlinesLabel")}
                  description={t("settings.notifications.deadlinesDesc")}
                />
                <Toggle
                  defaultOn={false}
                  label={t("settings.notifications.newslettersLabel")}
                  description={t("settings.notifications.newslettersDesc")}
                />
              </div>
              <div className="settings-card">
                <h3>{t("settings.notifications.focusTitle")}</h3>
                <Toggle
                  label={t("settings.notifications.quietLabel")}
                  description={t("settings.notifications.quietDesc")}
                />
                <div className="quiet-hours">
                  <span>
                    {t("settings.notifications.from")} <b>19:00</b>
                  </span>
                  <span>
                    {t("settings.notifications.to")} <b>08:30</b>
                  </span>
                  <span>{t("settings.notifications.weekdays")}</span>
                </div>
              </div>
            </>
          )}

          {activeTab === "Confidentialité" && (
            <>
              <SettingsTitle
                title={t("settings.privacy.title")}
                description={t("settings.privacy.desc")}
              />
              <div className="settings-card security-score">
                <span>
                  <Icon name="check" size={20} />
                </span>
                <div>
                  <b>{t("settings.privacy.scoreTitle")}</b>
                  <p>{t("settings.privacy.scoreDesc")}</p>
                </div>
                <strong>100%</strong>
              </div>
              <div className="settings-card">
                <h3>{t("settings.privacy.messagesTitle")}</h3>
                <Toggle
                  label={t("settings.privacy.pixelsLabel")}
                  description={t("settings.privacy.pixelsDesc")}
                />
                <Toggle
                  label={t("settings.privacy.remoteImagesLabel")}
                  description={t("settings.privacy.remoteImagesDesc")}
                />
                <Toggle
                  label={t("settings.privacy.privateAiLabel")}
                  description={t("settings.privacy.privateAiDesc")}
                />
              </div>
              <div className="settings-card danger-zone">
                <h3>{t("settings.privacy.dataTitle")}</h3>
                <p>{t("settings.privacy.dataDesc")}</p>
                <div>
                  <button>{t("settings.privacy.exportData")}</button>
                  <button>{t("settings.privacy.resetAura")}</button>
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
              const fieldKey = String(data.get("field") || "sender");
              const operatorKey = String(data.get("operator") || "contains");
              const value = String(data.get("value") || "").trim();
              const actionKey = String(data.get("action") || "addTag");
              const fieldLabelMap: Record<string, string> = {
                sender: t("settings.ruleModal.field.sender"),
                subject: t("settings.ruleModal.field.subject"),
                body: t("settings.ruleModal.field.body"),
                recipient: t("settings.ruleModal.field.recipient"),
                attachment: t("settings.ruleModal.field.attachment"),
              };
              const operatorLabelMap: Record<string, string> = {
                contains: t("settings.ruleModal.op.contains"),
                equals: t("settings.ruleModal.op.equals"),
                startsWith: t("settings.ruleModal.op.startsWith"),
                endsWith: t("settings.ruleModal.op.endsWith"),
                notContains: t("settings.ruleModal.op.notContains"),
              };
              const actionLabelMap: Record<string, string> = {
                addTag: t("settings.ruleModal.action.addTag"),
                markImportant: t("settings.ruleModal.action.markImportant"),
                archive: t("settings.ruleModal.action.archive"),
                snooze: t("settings.ruleModal.action.snooze"),
                forward: t("settings.ruleModal.action.forward"),
              };
              const fieldLabel = fieldLabelMap[fieldKey] || fieldKey;
              const operatorLabel = operatorLabelMap[operatorKey] || operatorKey;
              const actionLabel = actionLabelMap[actionKey] || actionKey;
              const inferredRuleType =
                fieldKey === "sender"
                  ? value.includes("@")
                    ? "sender"
                    : "domain"
                  : "keyword";
              const lowerName = name.toLowerCase();
              const targetCategory =
                lowerName.includes("urgent") || actionKey === "markImportant"
                  ? "urgent"
                  : lowerName.includes("newsletter") || actionKey === "archive"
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
                  condition: `${fieldLabel} ${operatorLabel} “${value}”`,
                  action: t("settings.ruleModal.thenAction", { action: actionLabel }),
                },
              ]);
              setRuleModalOpen(false);
              setSecondCondition(false);
              notify(t("settings.ruleModal.toastCreated"));
            }}
          >
            <header>
              <div>
                <span>
                  <Icon name="bolt" size={17} />
                </span>
                <div>
                  <b>{t("settings.ruleModal.title")}</b>
                  <small>{t("settings.ruleModal.subtitle")}</small>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRuleModalOpen(false)}
                aria-label={t("settings.ruleModal.closeAria")}
              >
                <Icon name="close" size={18} />
              </button>
            </header>

            <div className="rule-modal-body">
              <div className="rule-form-section">
                <span className="rule-form-step">1</span>
                <div>
                  <h3>{t("settings.ruleModal.step1Title")}</h3>
                  <p>{t("settings.ruleModal.step1Desc")}</p>
                  <div className="rule-name-row">
                    <label>
                      <span>{t("settings.ruleModal.nameLabel")}</span>
                      <input
                        required
                        name="name"
                        autoFocus
                        placeholder={t("settings.ruleModal.namePlaceholder")}
                      />
                    </label>
                    <label className="rule-color-field">
                      <span>{t("settings.ruleModal.colorLabel")}</span>
                      <input name="color" type="color" defaultValue="#7161d0" />
                    </label>
                  </div>
                </div>
              </div>

              <div className="rule-form-section">
                <span className="rule-form-step">2</span>
                <div>
                  <h3>{t("settings.ruleModal.step2Title")}</h3>
                  <p>{t("settings.ruleModal.step2Desc")}</p>
                  <div className="rule-condition">
                    <span>{t("settings.rules.if")}</span>
                    <select name="field" defaultValue="sender">
                      <option value="sender">{t("settings.ruleModal.field.sender")}</option>
                      <option value="subject">{t("settings.ruleModal.field.subject")}</option>
                      <option value="body">{t("settings.ruleModal.field.body")}</option>
                      <option value="recipient">{t("settings.ruleModal.field.recipient")}</option>
                      <option value="attachment">{t("settings.ruleModal.field.attachment")}</option>
                    </select>
                    <select name="operator" defaultValue="contains">
                      <option value="contains">{t("settings.ruleModal.op.contains")}</option>
                      <option value="equals">{t("settings.ruleModal.op.equals")}</option>
                      <option value="startsWith">{t("settings.ruleModal.op.startsWith")}</option>
                      <option value="endsWith">{t("settings.ruleModal.op.endsWith")}</option>
                      <option value="notContains">{t("settings.ruleModal.op.notContains")}</option>
                    </select>
                    <input required name="value" placeholder={t("settings.ruleModal.valuePlaceholder")} />
                  </div>
                  {secondCondition && (
                    <div className="rule-condition secondary">
                      <select defaultValue="and">
                        <option value="and">{t("settings.ruleModal.logic.and")}</option>
                        <option value="or">{t("settings.ruleModal.logic.or")}</option>
                      </select>
                      <select defaultValue="subject">
                        <option value="sender">{t("settings.ruleModal.field.sender")}</option>
                        <option value="subject">{t("settings.ruleModal.field.subject")}</option>
                        <option value="body">{t("settings.ruleModal.field.body")}</option>
                      </select>
                      <select defaultValue="contains">
                        <option value="contains">{t("settings.ruleModal.op.contains")}</option>
                        <option value="equals">{t("settings.ruleModal.op.equals")}</option>
                        <option value="notContains">{t("settings.ruleModal.op.notContains")}</option>
                      </select>
                      <input placeholder={t("settings.ruleModal.valuePlaceholder")} />
                      <button
                        type="button"
                        onClick={() => setSecondCondition(false)}
                        aria-label={t("settings.ruleModal.removeConditionAria")}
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
                      {t("settings.ruleModal.addCondition")}
                    </button>
                  )}
                </div>
              </div>

              <div className="rule-form-section">
                <span className="rule-form-step">3</span>
                <div>
                  <h3>{t("settings.ruleModal.step3Title")}</h3>
                  <p>{t("settings.ruleModal.step3Desc")}</p>
                  <div className="rule-action-row">
                    <span>{t("settings.ruleModal.then")}</span>
                    <select name="action" defaultValue="addTag">
                      <option value="addTag">{t("settings.ruleModal.action.addTag")}</option>
                      <option value="markImportant">{t("settings.ruleModal.action.markImportant")}</option>
                      <option value="archive">{t("settings.ruleModal.action.archive")}</option>
                      <option value="snooze">{t("settings.ruleModal.action.snooze")}</option>
                      <option value="forward">{t("settings.ruleModal.action.forward")}</option>
                    </select>
                    <div className="rule-tag-preview">
                      <i />
                      {t("settings.ruleModal.tagPreview")}
                    </div>
                  </div>
                </div>
              </div>

              <label className="rule-existing-toggle">
                <input type="checkbox" />
                <span>
                  <b>{t("settings.ruleModal.applyExistingTitle")}</b>
                  <small>{t("settings.ruleModal.applyExistingDesc")}</small>
                </span>
              </label>
            </div>

            <footer>
              <button type="button" onClick={() => setRuleModalOpen(false)}>
                {t("settings.ruleModal.cancel")}
              </button>
              <button type="submit">
                <Icon name="check" size={15} />
                {t("settings.ruleModal.submit")}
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
              notify(t("settings.account.toastConnected"));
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
                      provider: "embedded",
                      modelName: "auramate-v1",
                      enabled: true,
                    },
                  }),
                )
                .catch(() => {});
            }
            setAiProviderModal(null);
            notify(t("settings.ai.toastConfigured"));
          }}
        />
      )}
      {aiFirstRunOpen && (
        <AIProviderFirstRun
          onSkip={() => {
            setAiFirstRunOpen(false);
            notify(t("settings.aiFirstRun.toastSkipped"));
          }}
          onComplete={(provider) => {
            setAiProvider(provider);
            setAiFirstRunOpen(false);
            notify(t("settings.aiFirstRun.toastCompleted"));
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
  const { t } = useI18n();
  const [testStatus, setTestStatus] = useState<"idle" | "testing" | "success">("idle");
  const metadata = {
    claude: {
      name: "Claude",
      company: "Anthropic",
      mark: "C",
      description: t("settings.aiModal.claudeDesc"),
      className: "claude",
    },
    openai: {
      name: "OpenAI",
      company: t("settings.aiModal.openaiCompany"),
      mark: "O",
      description: t("settings.aiModal.openaiDesc"),
      className: "openai",
    },
    local: {
      name: t("settings.aiModal.localName"),
      company: t("settings.aiModal.localCompany"),
      mark: "L",
      description: t("settings.aiModal.localDesc"),
      className: "local",
    },
    auramate: {
      name: "AuraMate",
      company: t("settings.aiModal.auramateCompany"),
      mark: "A",
      description: t("settings.aiModal.auramateDesc"),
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
              <b>{t("settings.aiModal.configureTitle", { name: metadata.name })}</b>
              <small>{metadata.company}</small>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label={t("settings.ruleModal.closeAria")}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="ai-provider-modal-body">
          <div className="provider-description">
            <Icon name="sparkles" size={16} />
            <p>{metadata.description}</p>
            {active && <span>{t("settings.aiModal.activeBadge")}</span>}
          </div>

          {provider === "claude" && (
            <>
              <div className="provider-config-fields">
                <label className="full">
                  <span>{t("settings.aiModal.anthropicKey")}</span>
                  <input required type="password" placeholder="sk-ant-••••••••••••••••" />
                  <small>{t("settings.aiModal.keyEncryptedHint")}</small>
                </label>
                <label>
                  <span>{t("settings.aiModal.model")}</span>
                  <select defaultValue="Claude 3.5 Sonnet">
                    <option>Claude 3.5 Sonnet</option>
                    <option>Claude 3.5 Haiku</option>
                    <option>Claude 3 Opus</option>
                  </select>
                </label>
                <label>
                  <span>{t("settings.aiModal.maxContext")}</span>
                  <select defaultValue="auto">
                    <option value="auto">{t("settings.aiModal.contextAuto")}</option>
                    <option value="32k">{t("settings.aiModal.context32k")}</option>
                    <option value="100k">{t("settings.aiModal.context100k")}</option>
                    <option value="200k">{t("settings.aiModal.context200k")}</option>
                  </select>
                </label>
              </div>
            </>
          )}

          {provider === "openai" && (
            <div className="provider-config-fields">
              <label className="full">
                <span>{t("settings.aiModal.apiKey")}</span>
                <input required type="password" placeholder="sk-••••••••••••••••" />
              </label>
              <label className="full endpoint-field">
                <span>{t("settings.aiModal.endpointUrl")}</span>
                <input required type="url" defaultValue="https://api.openai.com/v1" />
                <small>{t("settings.aiModal.openaiEndpointHint")}</small>
              </label>
              <label>
                <span>{t("settings.aiModal.model")}</span>
                <input required defaultValue="gpt-4o-mini" />
              </label>
              <label>
                <span>{t("settings.aiModal.organization")}</span>
                <input placeholder={t("settings.aiModal.optional")} />
              </label>
            </div>
          )}

          {provider === "local" && (
            <>
              <div className="local-provider-notice">
                <Icon name="settings" size={16} />
                <div>
                  <b>{t("settings.aiModal.localNoticeTitle")}</b>
                  <p>{t("settings.aiModal.localNoticeDesc")}</p>
                </div>
              </div>
              <div className="provider-config-fields">
                <label className="full endpoint-field">
                  <span>{t("settings.aiModal.localEndpointLabel")}</span>
                  <input required type="url" defaultValue="http://localhost:11434/v1" />
                  <small>{t("settings.aiModal.localEndpointHint")}</small>
                </label>
                <label>
                  <span>{t("settings.aiModal.modelName")}</span>
                  <input required defaultValue="auramate-v1" />
                </label>
                <label>
                  <span>{t("settings.aiModal.keyOrToken")}</span>
                  <input type="password" placeholder={t("settings.aiModal.optional")} />
                </label>
              </div>
              <Toggle
                label={t("settings.aiModal.allowLanLabel")}
                description={t("settings.aiModal.allowLanDesc")}
              />
            </>
          )}

          {provider === "auramate" && (
            <>
              <div className="auramate-architecture">
                <div>
                  <span className="auramate-node decision">L</span>
                  <div>
                    <b>{t("settings.aiModal.layaTitle")}</b>
                    <small>{t("settings.aiModal.layaDesc")}</small>
                  </div>
                  <em>{t("settings.aiModal.fast")}</em>
                </div>
                <i>
                  <Icon name="arrowLeft" size={14} />
                </i>
                <div>
                  <span className="auramate-node custom">A</span>
                  <div>
                    <b>{t("settings.aiModal.customAuraTitle")}</b>
                    <small>{t("settings.aiModal.customAuraDesc")}</small>
                  </div>
                  <em>{t("settings.aiModal.specialized")}</em>
                </div>
              </div>
              <div className="auramate-benefits">
                <div>
                  <Icon name="bolt" size={15} />
                  <span>
                    <b>{t("settings.aiModal.instantTitle")}</b>
                    <small>{t("settings.aiModal.instantDesc")}</small>
                  </span>
                </div>
                <div>
                  <Icon name="mail" size={15} />
                  <span>
                    <b>{t("settings.aiModal.trainedTitle")}</b>
                    <small>{t("settings.aiModal.trainedDesc")}</small>
                  </span>
                </div>
                <div>
                  <Icon name="check" size={15} />
                  <span>
                    <b>{t("settings.aiModal.zeroConfigTitle")}</b>
                    <small>{t("settings.aiModal.zeroConfigDesc")}</small>
                  </span>
                </div>
              </div>
              <div className="auramate-mode">
                <span>{t("settings.aiModal.privacyMode")}</span>
                <div className="segmented-setting">
                  <button type="button" className="active">
                    {t("settings.aiModal.modeHybrid")}
                  </button>
                  <button type="button">{t("settings.aiModal.modeLocalFirst")}</button>
                  <button type="button">{t("settings.aiModal.modePerformance")}</button>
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
                    {t("settings.aiModal.testing")}
                  </>
                ) : testStatus === "success" ? (
                  <>
                    <Icon name="check" size={14} />
                    {t("settings.aiModal.testSuccess")}
                  </>
                ) : (
                  <>
                    <Icon name="bolt" size={14} />
                    {t("settings.aiModal.testAction")}
                  </>
                )}
              </button>
              {testStatus === "success" && <span>{t("settings.aiModal.testLatency")}</span>}
            </div>
          )}
        </div>

        <footer>
          <span>
            <Icon name="check" size={13} />
            {t("settings.aiModal.storedSecurely")}
          </span>
          <div>
            <button type="button" onClick={onClose}>
              {t("settings.aiModal.cancel")}
            </button>
            <button type="submit">
              {active ? t("settings.aiModal.save") : t("settings.aiModal.saveAndEnable")}
            </button>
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
  const { locale, t } = useI18n();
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

  const downloadedGb = (Math.round((progress / 100) * 1.1 * 10) / 10).toLocaleString(locale);

  return (
    <div className="ai-first-run-backdrop">
      <section className="ai-first-run-modal">
        <header>
          <div>
            <img src={auraMailDark} alt="" />
            <span>
              <b>{t("settings.aiFirstRun.connectedTitle")}</b>
              <small>{t("settings.aiFirstRun.optionalStep")}</small>
            </span>
          </div>
          <button onClick={onSkip}>
            {t("settings.aiFirstRun.skip")}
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
                <h2>{t("settings.aiFirstRun.chooseTitle")}</h2>
                <p>{t("settings.aiFirstRun.chooseDesc")}</p>
              </div>
            </div>
            <div className="first-run-provider-grid">
              <button onClick={() => choose("auramate")} className="recommended">
                <span className="ai-provider-mark auramate">
                  <img src={auraMailDark} alt="AuraMate" />
                </span>
                <div>
                  <b>AuraMate</b>
                  <small>{t("settings.aiFirstRun.auramateDesc")}</small>
                </div>
                <em>{t("settings.aiFirstRun.recommended")}</em>
              </button>
              <button onClick={() => choose("claude")}>
                <span className="ai-provider-mark claude">
                  <BrandLogo brand="claude" label="Claude" />
                </span>
                <div>
                  <b>Claude</b>
                  <small>{t("settings.aiFirstRun.claudeDesc")}</small>
                </div>
              </button>
              <button onClick={() => choose("openai")}>
                <span className="ai-provider-mark openai">
                  <BrandLogo brand="openai" label="OpenAI" />
                </span>
                <div>
                  <b>{t("settings.aiFirstRun.openaiTitle")}</b>
                  <small>{t("settings.aiFirstRun.openaiDesc")}</small>
                </div>
              </button>
              <button onClick={() => choose("local")}>
                <span className="ai-provider-mark local">
                  <LocalMachineLogo />
                </span>
                <div>
                  <b>{t("settings.aiModal.localName")}</b>
                  <small>{t("settings.aiFirstRun.localDesc")}</small>
                </div>
              </button>
            </div>
            <div className="first-run-privacy">
              <Icon name="check" size={14} />
              <span>
                <b>{t("settings.aiFirstRun.controlTitle")}</b>
                <small>{t("settings.aiFirstRun.controlDesc")}</small>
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
              {t("settings.aiFirstRun.back")}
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
                  {t("settings.aiModal.configureTitle", {
                    name:
                      selected === "claude"
                        ? "Claude"
                        : selected === "openai"
                          ? t("settings.aiFirstRun.openaiTitle")
                          : t("settings.aiFirstRun.configureLocal"),
                  })}
                </h2>
                <p>{t("settings.aiFirstRun.encryptedNotice")}</p>
              </div>
            </div>
            <div className="first-run-fields">
              {selected !== "local" && (
                <label>
                  <span>{t("settings.aiModal.apiKey")}</span>
                  <input required type="password" placeholder="••••••••••••••••••••" />
                </label>
              )}
              {(selected === "openai" || selected === "local") && (
                <label>
                  <span>{t("settings.aiModal.endpointUrl")}</span>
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
                <span>{t("settings.aiModal.model")}</span>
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
                {t("settings.aiFirstRun.configureLater")}
              </button>
              <button type="submit">{t("settings.aiFirstRun.testAndEnable")}</button>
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
            <h2>{t("settings.aiFirstRun.installingTitle")}</h2>
            <p>{t("settings.aiFirstRun.installingDesc")}</p>
            <div className="download-total">
              <div>
                <span>{t("settings.aiFirstRun.totalProgress")}</span>
                <b>{progress}%</b>
              </div>
              <i>
                <em style={{ width: `${progress}%` }} />
              </i>
              <small>{t("settings.aiFirstRun.gbProgress", { downloaded: downloadedGb })}</small>
            </div>
            <div className="download-models">
              <div>
                <span className="auramate-node decision">L</span>
                <div>
                  <b>{t("settings.aiModal.layaTitle")}</b>
                  <small>{t("settings.aiFirstRun.layaSize")}</small>
                  <i>
                    <em style={{ width: `${Math.min(progress * 1.5, 100)}%` }} />
                  </i>
                </div>
                <strong>
                  {progress >= 67
                    ? t("settings.aiFirstRun.installed")
                    : t("settings.aiFirstRun.downloading")}
                </strong>
              </div>
              <div>
                <span className="auramate-node custom">A</span>
                <div>
                  <b>{t("settings.aiModal.customAuraTitle")}</b>
                  <small>{t("settings.aiFirstRun.customAuraSize")}</small>
                  <i>
                    <em style={{ width: `${Math.max(0, (progress - 35) * 1.54)}%` }} />
                  </i>
                </div>
                <strong>
                  {progress < 35
                    ? t("settings.aiFirstRun.waiting")
                    : t("settings.aiFirstRun.downloading")}
                </strong>
              </div>
            </div>
            <div className="download-note">
              <Icon name="check" size={14} />
              {t("settings.aiFirstRun.backgroundNote")}
            </div>
          </div>
        )}

        {stage === "ready" && (
          <div className="auramate-ready">
            <span>
              <Icon name="check" size={27} />
            </span>
            <h2>{t("settings.aiFirstRun.readyTitle")}</h2>
            <p>{t("settings.aiFirstRun.readyDesc")}</p>
            <div>
              <span>
                <b>{t("settings.aiFirstRun.spaceUsedValue")}</b>
                <small>{t("settings.aiFirstRun.spaceUsedLabel")}</small>
              </span>
              <span>
                <b>{t("settings.aiFirstRun.modelsCountValue")}</b>
                <small>{t("settings.aiFirstRun.modelsCountLabel")}</small>
              </span>
              <span>
                <b>{t("settings.aiFirstRun.privateValue")}</b>
                <small>{t("settings.aiFirstRun.privateLabel")}</small>
              </span>
            </div>
            <button onClick={() => onComplete("auramate")}>
              {t("settings.aiFirstRun.finish")}
            </button>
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
  const { t } = useI18n();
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
                {enabled ? t("settings.rules.disable") : t("settings.rules.enable")}
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                className="danger"
                onClick={onDelete}
                aria-label={t("settings.rules.deleteAria")}
              >
                {t("settings.rules.delete")}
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
        <span>{t("settings.rules.if")}</span>
        <p>
          {condition}
          <small>{second}</small>
        </p>
        <Icon name="arrowLeft" size={15} />
        <span>{t("settings.ruleModal.then")}</span>
        <b>{actionLabel || t("settings.ruleModal.action.addTag")}</b>
      </div>
    </article>
  );
}




function LocalModelCard({
  title,
  defaultDesc,
  downloadLabel,
  badge,
  readyLabel,
  notInstalledLabel,
  checkCmd,
  installCmd,
  cancelCmd,
  removeCmd,
  progressEvent,
  activeProvider,
  onSelectLocal,
  onSelectExternal,
}: {
  title: string;
  defaultDesc: string;
  downloadLabel: string;
  badge?: string;
  readyLabel?: string;
  notInstalledLabel?: string;
  checkCmd: string;
  installCmd: string;
  cancelCmd: string;
  removeCmd: string;
  progressEvent: string;
  activeProvider?: AIProvider | null;
  onSelectLocal?: () => void;
  onSelectExternal?: () => void;
}) {
  const { t } = useI18n();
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
      }>(checkCmd);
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
      }>(progressEvent, (ev) => {
        setProgress(ev.payload);
      }).then((fn) => {
        unlisten = fn;
      });
    }
    return () => {
      unlisten?.();
    };
  }, [checkCmd, progressEvent]);

  const handleInstall = async () => {
    setError(null);
    setDownloading(true);
    try {
      const res = await invoke<{
        installed: boolean;
        ollamaAvailable: boolean;
        message: string;
      }>(installCmd, { url: null });
      setStatus(res);
      onSelectLocal?.();
    } catch (e) {
      setError(String(e));
    } finally {
      setDownloading(false);
    }
  };

  const handleCancel = async () => {
    await invoke(cancelCmd).catch(() => {});
  };

  const handleRemove = async () => {
    setError(null);
    const res = await invoke<{
      installed: boolean;
      ollamaAvailable: boolean;
      message: string;
    }>(removeCmd);
    setStatus(res);
    if (activeProvider === "auramate") {
      onSelectExternal?.();
    }
  };

  const resolvedBadge = badge ?? (status?.installed ? readyLabel : notInstalledLabel) ?? "";

  return (
    <div className="settings-card" style={{ marginBottom: 16 }}>
      <div className="ai-provider-heading">
        <div>
          <h3>{title}</h3>
          <p>{status?.message ?? defaultDesc}</p>
        </div>
        {resolvedBadge && <span>{resolvedBadge}</span>}
      </div>

      {downloading && progress && (
        <div style={{ margin: "12px 0" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
            <span>{progress.status}</span>
            <span>
              {progress.downloadedMb.toFixed(0)} / {progress.totalMb.toFixed(0)}{" "}
              {t("settings.auramateCard.mbUnit")} ({progress.percent.toFixed(1)}%)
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
          <button type="button" style={aiBtnPrimaryStyle} onClick={handleInstall}>
            {downloadLabel}
          </button>
        )}
        {downloading && (
          <button type="button" style={aiBtnSecondaryStyle} onClick={handleCancel}>
            {t("settings.auramateCard.cancelDownload")}
          </button>
        )}
        {status?.installed && (
          <>
            {onSelectLocal && (
              <button
                type="button"
                style={activeProvider === "auramate" ? aiBtnPrimaryStyle : aiBtnSecondaryStyle}
                onClick={onSelectLocal}
              >
                {t("settings.auramateCard.useLocal")}
              </button>
            )}
            {onSelectExternal && (
              <button
                type="button"
                style={activeProvider !== "auramate" ? aiBtnPrimaryStyle : aiBtnSecondaryStyle}
                onClick={onSelectExternal}
              >
                {t("settings.auramateCard.useExternal")}
              </button>
            )}
            <button type="button" style={aiBtnSecondaryStyle} onClick={handleRemove}>
              {t("settings.auramateCard.removeModel")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

const aiBtnSecondaryStyle: React.CSSProperties = {
  padding: "7px 14px",
  borderRadius: 8,
  border: "1px solid var(--appearance-border, rgba(128,128,128,0.28))",
  background: "var(--appearance-chrome, rgba(128,128,128,0.08))",
  color: "inherit",
  fontSize: 13,
  fontWeight: 500,
  cursor: "pointer",
};

const aiBtnPrimaryStyle: React.CSSProperties = {
  ...aiBtnSecondaryStyle,
  background: "var(--accent, #6366f1)",
  borderColor: "var(--accent, #6366f1)",
  color: "#ffffff",
};

function OnnxTriageCard() {
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<{ status?: string }>("onnx-triage-install-progress", (e) => {
      if (e.payload?.status) setStatusText(e.payload.status);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleInstall = async () => {
    setInstalling(true);
    setError(null);
    setStatusText("Téléchargement du classifieur ONNX QInt8 (~129 Mo)…");
    try {
      const ok = await invoke<boolean>("install_onnx_triage_model");
      setInstalled(ok);
      setStatusText(ok ? "Classifieur ONNX QInt8 installé." : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="settings-card" style={{ marginBottom: 14 }}>
      <div className="ai-provider-heading" style={{ marginBottom: 10 }}>
        <div>
          <h3>Triage léger ONNX QInt8 (multilingual-MiniLM)</h3>
          <p>
            Classifieur CPU isolé (~113 Mo) + parseur de dates FR/EN, sans charger de second LLM.
          </p>
        </div>
        <span>{installed ? "Installé" : "À la demande"}</span>
      </div>
      {statusText && <p style={{ fontSize: 12, opacity: 0.85, marginBottom: 8 }}>{statusText}</p>}
      {error && <p style={{ color: "#ef4444", fontSize: 12, marginBottom: 8 }}>{error}</p>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          style={aiBtnPrimaryStyle}
          disabled={installing}
          onClick={() => void handleInstall()}
        >
          {installing ? "Installation…" : installed ? "Vérifier / Réinstaller ONNX" : "Installer le classifieur ONNX (~129 Mo)"}
        </button>
      </div>
    </div>
  );
}

type AiEngineStatusDto = {
  state: string;
  provider: string;
  activeProfile: string;
  backend: string;
  rssMb: number;
  binaryInstalled: boolean;
  modelInstalled: boolean;
  legacyAuradecisionMb: number;
  message: string;
};

function EmbeddedAiEngineCard() {
  const [status, setStatus] = useState<AiEngineStatusDto | null>(null);
  const [profile, setProfile] = useState<string>("auto");
  const [busy, setBusy] = useState<boolean>(false);
  const [installProgress, setInstallProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const dto = await invoke<AiEngineStatusDto>("get_ai_engine_status");
      setStatus(dto);
    } catch {
      // ignore outside Tauri
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    void invoke<{ hardwareProfile?: string }>("get_ai_settings")
      .then((s) => {
        if (s?.hardwareProfile) setProfile(s.hardwareProfile);
      })
      .catch(() => {});

    let unlistenStatus: (() => void) | undefined;
    let unlistenProgress: (() => void) | undefined;
    void listen("ai-engine-status", () => {
      void refreshStatus();
    })
      .then((fn) => {
        unlistenStatus = fn;
      })
      .catch(() => {});
    void listen<{ status?: string }>("ai-engine-install-progress", (e) => {
      if (e.payload?.status) setInstallProgress(e.payload.status);
    })
      .then((fn) => {
        unlistenProgress = fn;
      })
      .catch(() => {});

    return () => {
      if (unlistenStatus) unlistenStatus();
      if (unlistenProgress) unlistenProgress();
    };
  }, [refreshStatus]);

  const handleInstall = async () => {
    setBusy(true);
    setError(null);
    setInstallProgress("Téléchargement de llama-server…");
    try {
      const dto = await invoke<AiEngineStatusDto>("install_ai_engine");
      setStatus(dto);
      setInstallProgress(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRestart = async () => {
    setBusy(true);
    setError(null);
    try {
      const dto = await invoke<AiEngineStatusDto>("restart_ai_engine");
      setStatus(dto);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    setError(null);
    try {
      await invoke("stop_ai_engine");
      await refreshStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleProfileChange = async (nextProfile: string) => {
    setProfile(nextProfile);
    setError(null);
    try {
      const dto = await invoke<AiEngineStatusDto>("set_hardware_profile", {
        profile: nextProfile,
      });
      setStatus(dto);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleCleanupLegacy = async () => {
    setBusy(true);
    setError(null);
    try {
      await invoke<number>("cleanup_legacy_auradecision");
      await refreshStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-card" style={{ marginBottom: 14 }}>
      <div className="ai-provider-heading" style={{ marginBottom: 10 }}>
        <div>
          <h3>Moteur IA Embarqué (llama-server)</h3>
          <p>{status?.message || "Chargé à la demande et déchargé au repos (0 Mo)."}</p>
        </div>
        <span>
          {status?.state === "running"
            ? `Actif · ${status.rssMb} Mo`
            : status?.state === "starting"
              ? "Démarrage…"
              : status?.state === "error"
                ? "Erreur"
                : "Veille · 0 Mo"}
        </span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <label style={{ fontSize: 12.5, opacity: 0.85 }}>
          Profil matériel :
          <select
            value={profile}
            onChange={(e) => void handleProfileChange(e.target.value)}
            style={{ marginLeft: 8 }}
          >
            <option value="auto">Auto ({status?.activeProfile || "auto"})</option>
            <option value="eco">Éco (≤ 8 Go RAM)</option>
            <option value="balanced">Équilibré (8–24 Go RAM)</option>
            <option value="performance">Performance (≥ 24 Go RAM)</option>
          </select>
        </label>
      </div>

      {installProgress && (
        <p style={{ fontSize: 12, opacity: 0.85, marginBottom: 8 }}>{installProgress}</p>
      )}
      {error && (
        <p style={{ color: "#ef4444", fontSize: 12, marginBottom: 8 }}>{error}</p>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {!status?.binaryInstalled && (
          <button type="button" style={aiBtnPrimaryStyle} disabled={busy} onClick={() => void handleInstall()}>
            Installer le moteur
          </button>
        )}
        {status?.binaryInstalled && (
          <>
            <button type="button" style={aiBtnSecondaryStyle} disabled={busy} onClick={() => void handleRestart()}>
              Redémarrer
            </button>
            <button type="button" style={aiBtnSecondaryStyle} disabled={busy} onClick={() => void handleStop()}>
              Arrêter
            </button>
          </>
        )}
        {(status?.legacyAuradecisionMb ?? 0) > 0 && (
          <button type="button" style={aiBtnSecondaryStyle} disabled={busy} onClick={() => void handleCleanupLegacy()}>
            Supprimer l&apos;ancien auradecision-v3 ({status?.legacyAuradecisionMb} Mo)
          </button>
        )}
      </div>
    </div>
  );
}
