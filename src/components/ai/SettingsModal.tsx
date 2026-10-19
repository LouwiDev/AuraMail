import React, { useState } from "react";
import { AISettings, AIProviderType, LearnedRule } from "../../types";
import { AppLanguage, AppPreferences, BuiltInModules } from "../../utils/preferences";
import { getTranslations } from "../../utils/translations";
import { X, Sparkles, Key, Server, Cpu, Check, Brain, RotateCcw, Palette } from "lucide-react";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AISettings;
  onSave: (newSettings: AISettings) => void;
  learnedRules?: LearnedRule[];
  onResetLearning?: () => void;
  onTestProvider?: (settings: AISettings) => Promise<string>;
  initialTab?: "byok" | "learning" | "theme" | "plugins";
  preferences: AppPreferences;
  onSavePreferences: (preferences: AppPreferences) => void;
}

const DEFAULT_CSS = `/* AuraMail — Slate & Indigo */
:root {
  --zen-bg: #0b0d13;
  --zen-surface: #10131b;
  --zen-elevated: #1a1f2b;
  --zen-border: #252b38;
  --zen-hover: #202635;
  --zen-accent: #7588ff;
  --zen-accent-hover: #8e9cff;
  --zen-text: #e5e7eb;
  --zen-muted: #9aa3b4;
  --zen-subtle: #697386;
  --zen-radius: 9px;
}`;

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSave,
  learnedRules = [],
  onResetLearning,
  onTestProvider,
  initialTab = "byok",
  preferences,
  onSavePreferences,
}) => {
  const [activeTab, setActiveTab] = useState<"byok" | "learning" | "theme" | "plugins">(initialTab);
  const t = getTranslations(preferences.language);
  const [language, setLanguage] = useState<AppLanguage>(preferences.language);
  const [modules, setModules] = useState<BuiltInModules>(preferences.modules);
  const [current, setCurrent] = useState<AISettings>(settings);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [providerTest, setProviderTest] = useState<string | null>(null);
  const [isTestingProvider, setIsTestingProvider] = useState(false);
  const [cloudConsent, setCloudConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [customCss, setCustomCss] = useState(() => {
    return localStorage.getItem("auramail_custom_css") || DEFAULT_CSS;
  });

  // Mettre à jour l'onglet actif et les réglages visibles lors de l'ouverture.
  React.useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setCurrent({ ...settings, apiKey: settings.apiKey ? "••••••••" : "" });
      setLanguage(preferences.language);
      setModules(preferences.modules);
      if (!preferences.modules.customThemes) setActiveTab((currentTab) => currentTab === "theme" ? "plugins" : currentTab);
      setProviderTest(null);
      setSaveError(null);
      setCloudConsent(settings.providerType !== "ollama");
    }
  }, [isOpen, initialTab, settings, preferences]);

  if (!isOpen) return null;

  const handleSavePreferences = () => {
    onSavePreferences({ language, modules });
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 1200);
  };

  const handleSave = async () => {
    if (current.providerType !== "ollama" && !cloudConsent) {
      if (!window.confirm(t.cloudConsent)) return;
      setCloudConsent(true);
    }
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({ ...current, autoTriage: false });
      setCurrent((previous) => ({ ...previous, apiKey: "" }));
      setSavedSuccess(true);
      setTimeout(() => {
        setSavedSuccess(false);
        onClose();
      }, 600);
    } catch (error) {
      setSaveError(String(error));
    } finally {
      setSaving(false);
    }
  };

  const handleApplyCustomCss = (newCss: string) => {
    setCustomCss(newCss);
    localStorage.setItem("auramail_custom_css", newCss);
    let styleTag = document.getElementById("auramail-custom-theme");
    if (!styleTag) {
      styleTag = document.createElement("style");
      styleTag.id = "auramail-custom-theme";
      document.head.appendChild(styleTag);
    }
    styleTag.textContent = newCss;
  };

  const handleResetCss = () => {
    handleApplyCustomCss(DEFAULT_CSS);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-zen-surface border border-zen-border rounded-xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header Modal & Tabs */}
        <div className="flex items-center justify-between px-6 pt-4 pb-2 border-b border-zen-border">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-zen-accent" />
            <h2 className="font-semibold text-zen-text text-base">
              {t.settingsTitle}
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label={t.closeSettings}
            className="p-1 rounded-lg text-zen-muted hover:text-zen-text hover:bg-zen-hover transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="flex border-b border-zen-border px-6 pt-2 gap-4 text-xs font-medium">
          <button
            onClick={() => setActiveTab("byok")}
            className={`pb-2.5 flex items-center gap-1.5 border-b-2 transition ${
              activeTab === "byok"
                ? "border-zen-accent text-zen-text"
                : "border-transparent text-zen-muted hover:text-zen-text"
            }`}
          >
            <Key className="w-3.5 h-3.5" />
            <span>{t.providersTab}</span>
          </button>
          <button              onClick={() => setActiveTab("learning")}
              className={`pb-2.5 flex items-center gap-1.5 border-b-2 transition ${
              activeTab === "learning"
                ? "border-zen-accent text-zen-text"
                : "border-transparent text-zen-muted hover:text-zen-text"
            }`}
          >
            <Brain className="w-3.5 h-3.5 text-zen-accent" />
            <span>{t.memoryTab(learnedRules.length)}</span>
          </button>
          <button
            onClick={() => setActiveTab("theme")}
            disabled={!modules.customThemes}
            className={`pb-2.5 flex items-center gap-1.5 border-b-2 transition disabled:opacity-40 disabled:cursor-not-allowed ${
              activeTab === "theme"
                ? "border-zen-accent text-zen-text"
                : "border-transparent text-zen-muted hover:text-zen-text"
            }`}
          >
            <Palette className="w-3.5 h-3.5 text-zen-accent" />
            <span>{t.themeTab}</span>
          </button>
          <button
            onClick={() => setActiveTab("plugins")}
            className={`pb-2.5 flex items-center gap-1.5 border-b-2 transition ${activeTab === "plugins" ? "border-zen-accent text-zen-text" : "border-transparent text-zen-muted hover:text-zen-text"}`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>{t.pluginsTab}</span>
          </button>
        </div>

        {/* Corps des Paramètres */}
        <div className="p-6 space-y-5 text-sm max-h-[480px] overflow-y-auto">
          {activeTab === "plugins" ? (
            <div className="space-y-4">
              <section className="space-y-1">
                <h3 className="text-sm font-semibold text-zen-text">{t.language}</h3>
                <p className="text-xs text-zen-muted">{t.languageSaved}</p>
                <select aria-label={t.language} value={language} onChange={(event) => setLanguage(event.target.value as AppLanguage)} className="w-full rounded-lg border border-zen-border bg-zen-bg px-3 py-2 text-sm text-zen-text">
                  <option value="fr">{t.languageFrench}</option>
                  <option value="en">{t.languageEnglish}</option>
                </select>
              </section>
              <section className="space-y-2 border-t border-zen-border pt-4">
                <h3 className="text-sm font-semibold text-zen-text">{t.pluginsTab}</h3>
                <p className="text-xs text-zen-muted">{t.pluginPrivacy}</p>
                {([
                  ["aiTriage", t.moduleAiTriage, t.moduleAiDescription],
                  ["emailTags", t.moduleEmailTags, t.moduleTagsDescription],
                  ["customThemes", t.moduleThemes, t.moduleThemesDescription],
                ] as const).map(([id, label, description]) => (
                  <label key={id} className="flex items-start gap-3 rounded-lg border border-zen-border bg-zen-elevated p-3">
                    <input type="checkbox" checked={modules[id]} onChange={(event) => setModules((currentModules) => ({ ...currentModules, [id]: event.target.checked }))} className="mt-1 accent-zen-accent" />
                    <span><span className="block text-xs font-medium text-zen-text">{label}</span><span className="block text-[11px] text-zen-subtle">{description}</span></span>
                  </label>
                ))}
              </section>
            </div>
          ) : activeTab === "byok" ? (
            <>
              {/* Choix du fournisseur */}
              <div>
                <label className="block text-xs font-semibold uppercase text-zen-subtle mb-2">
                  {t.providerActive}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: "ollama", label: t.providerOllama, icon: Cpu },
                    { id: "claude", label: "Anthropic Claude", icon: Sparkles },
                    { id: "gemini", label: "Google Gemini", icon: Server },
                    { id: "openai_compatible", label: "OpenAI-Compatible", icon: Key },
                  ].map((prov) => {
                    const Icon = prov.icon;
                    const isSelected = current.providerType === prov.id;
                    return (
                      <button
                        key={prov.id}
                        onClick={() => {
                          const providerType = prov.id as AIProviderType;
                          if (providerType !== current.providerType) setCloudConsent(providerType === "ollama");
                          setCurrent({
                            ...current,
                            providerType,
                            apiKey: providerType === current.providerType && current.apiKey ? "••••••••" : "",
                            model: providerType === "ollama" ? "llama3.2" : providerType === "claude" ? "claude-haiku-5-5" : providerType === "gemini" ? "gemini-3.8-flash" : "gpt-4o-mini",
                            baseUrl: providerType === "ollama" ? "http://127.0.0.1:11434" : providerType === "openai_compatible" ? "https://api.openai.com/v1" : "",
                          });
                        }}
                        className={`flex items-center gap-2 p-3 rounded-xl border text-left transition ${
                          isSelected
                            ? "border-zen-accent bg-zen-elevated text-zen-text font-medium"
                            : "border-zen-border bg-zen-surface text-zen-muted hover:text-zen-text"
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0 text-zen-accent" />
                        <span className="text-xs truncate">{prov.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Configuration spécifique selon fournisseur */}
              {current.providerType === "ollama" ? (
                <div className="space-y-3 bg-zen-elevated p-4 rounded-xl border border-zen-border">
                  <div>
                    <label className="block text-xs text-zen-muted mb-1">
                      {t.ollamaUrl}
                    </label>
                    <input
                      type="text"
                      value={current.baseUrl || "http://127.0.0.1:11434"}
                      onChange={(e) =>
                        setCurrent({ ...current, baseUrl: e.target.value })
                      }
                      className="w-full px-3 py-1.5 bg-zen-bg border border-zen-border rounded-lg text-xs text-zen-text focus:outline-none focus:border-zen-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zen-muted mb-1">
                      {t.localModel}
                    </label>
                    <input
                      type="text"
                      value={current.model || "llama3.2"}
                      onChange={(e) =>
                        setCurrent({ ...current, model: e.target.value })
                      }
                      placeholder="llama3.2, mistral, gemma2..."
                      className="w-full px-3 py-1.5 bg-zen-bg border border-zen-border rounded-lg text-xs text-zen-text focus:outline-none focus:border-zen-accent"
                    />
                  </div>
                  <p className="text-[11px] text-zen-subtle">
                    🛡️ {t.localPrivacy}
                  </p>
                </div>
              ) : (
                <div className="space-y-3 bg-zen-elevated p-4 rounded-xl border border-zen-border">
                  <div>
                    <label className="block text-xs text-zen-muted mb-1">{t.apiKey}</label>
                    <input
                      type="password"
                      value={current.apiKey}
                      onChange={(e) =>
                        setCurrent({ ...current, apiKey: e.target.value })
                      }
                      placeholder={current.apiKey === "••••••••" ? t.replaceApiKey : t.enterApiKey}
                      className="w-full px-3 py-1.5 bg-zen-bg border border-zen-border rounded-lg text-xs text-zen-text focus:outline-none focus:border-zen-accent font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zen-muted mb-1">{t.model}</label>
                    <input
                      type="text"
                      value={current.model}
                      onChange={(e) =>
                        setCurrent({ ...current, model: e.target.value })
                      }
                      placeholder={current.providerType === "claude" ? "claude-haiku-5-5" : current.providerType === "gemini" ? "gemini-3.8-flash" : "gpt-4o-mini"}
                      className="w-full px-3 py-1.5 bg-zen-bg border border-zen-border rounded-lg text-xs text-zen-text focus:outline-none focus:border-zen-accent"
                    />
                  </div>
                  {current.providerType === "openai_compatible" && (
                    <div>
                      <label className="block text-xs text-zen-muted mb-1">
                        {t.apiBaseUrl}
                      </label>
                      <input
                        type="text"
                        value={current.baseUrl || "https://api.openai.com/v1"}
                        onChange={(e) =>
                          setCurrent({ ...current, baseUrl: e.target.value })
                        }
                        placeholder="https://api.groq.com/openai/v1"
                        className="w-full px-3 py-1.5 bg-zen-bg border border-zen-border rounded-lg text-xs text-zen-text focus:outline-none focus:border-zen-accent"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="p-3 rounded-xl bg-zen-elevated border border-zen-border text-xs text-zen-muted">
                {t.triageDisclosure}
                {current.providerType !== "ollama" && <p className="mt-1 text-amber-300">{t.cloudProviderDisclosure(current.providerType)}</p>}
              </div>
              {saveError && <p role="alert" className="text-xs text-rose-400">{t.saveFailed}: {saveError}</p>}
              <div className="flex items-center gap-2">
                <button disabled={isTestingProvider || !onTestProvider || saving} onClick={async () => { setIsTestingProvider(true); setProviderTest(null); try { setProviderTest(await onTestProvider!(current)); } catch (error) { setProviderTest(String(error)); } finally { setIsTestingProvider(false); } }} className="px-3 py-1.5 rounded-lg border border-zen-border text-xs text-zen-text disabled:opacity-50">{isTestingProvider ? t.testingConnection : t.testConnection}</button>
                {providerTest && <span className="text-xs text-zen-muted">{providerTest}</span>}
              </div>
            </>
          ) : activeTab === "learning" ? (
            /* Onglet Apprentissage & Mémoire */
            <div className="space-y-4">
              <div className="p-3.5 bg-zen-elevated rounded-xl border border-zen-border text-xs leading-relaxed text-zen-muted">
                <span className="font-semibold text-zen-text block mb-1">
                  🧠 {t.learningTitle}
                </span>
                {t.learningDescription}
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold uppercase text-zen-subtle">
                    {t.activeLearnedRules(learnedRules.length)}
                  </span>
                  {learnedRules.length > 0 && onResetLearning && (
                    <button
                      onClick={onResetLearning}
                      className="flex items-center gap-1 text-[11px] text-red-400 hover:text-red-300 transition"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t.resetMemory}</span>
                    </button>
                  )}
                </div>

                {learnedRules.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zen-subtle border border-dashed border-zen-border rounded-xl">
                    {t.noLearnedRules}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {learnedRules.map((rule) => (
                      <div
                        key={rule.id}
                        className="p-3 bg-zen-elevated border border-zen-border rounded-xl text-xs flex items-center justify-between"
                      >
                        <div>
                          <div className="font-medium text-zen-text">{rule.ruleText}</div>
                          <div className="text-[11px] text-zen-subtle">
                            {t.learnedSamples(rule.sampleCount)}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-zen-elevated border border-zen-border text-zen-text text-[10px] font-semibold">
                          {Math.round(rule.confidence * 100)}% {t.confidence}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : activeTab === "theme" && modules.customThemes ? (
            /* Onglet Thème & Personnalisation CSS */
            <div className="space-y-4">
              <div className="p-3.5 bg-zen-elevated rounded-xl border border-zen-border text-xs leading-relaxed text-zen-muted">
                <span className="font-semibold text-zen-text block mb-1">
                  🎨 {t.cssCustomization}
                </span>
                {t.themeDescription}
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase text-zen-subtle">
                  {t.cssVariables}
                </span>
                <button
                  onClick={handleResetCss}
                  className="flex items-center gap-1 text-[11px] text-zen-muted hover:text-zen-text transition"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{t.resetBlackWhite}</span>
                </button>
              </div>

              <div className="border border-zen-border rounded-xl overflow-hidden bg-zen-bg">
                <textarea
                  value={customCss}
                  onChange={(e) => handleApplyCustomCss(e.target.value)}
                  rows={10}
                  className="w-full p-3 bg-transparent text-xs text-zen-text font-mono focus:outline-none resize-none leading-relaxed"
                  placeholder={t.cssPlaceholder}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  onClick={() =>
                    handleApplyCustomCss(`:root {
  --zen-bg: #000000;
  --zen-surface: #0a0a0a;
  --zen-elevated: #141414;
  --zen-border: #262626;
  --zen-hover: #1f1f1f;
  --zen-accent: #ffffff;
  --zen-accent-hover: #e5e5e5;
  --zen-text: #ffffff;
  --zen-muted: #a3a3a3;
  --zen-subtle: #737373;
  --zen-radius: 12px;
}`)
                  }
                  className="p-2.5 rounded-lg border border-zen-border bg-zen-elevated text-left hover:border-zen-accent transition"
                >
                  <div className="font-semibold text-zen-text">⚫ {t.pureBlackWhite}</div>
                  <div className="text-[10px] text-zen-subtle">{t.oledContrast}</div>
                </button>

                <button
                  onClick={() =>
                    handleApplyCustomCss(`:root {
  --zen-bg: #0f1115;
  --zen-surface: #181b20;
  --zen-elevated: #21252d;
  --zen-border: #2e3440;
  --zen-hover: #3b4252;
  --zen-accent: #88c0d0;
  --zen-accent-hover: #81a1c1;
  --zen-text: #eceff4;
  --zen-muted: #d8dee9;
  --zen-subtle: #4c566a;
  --zen-radius: 12px;
}`)
                  }
                  className="p-2.5 rounded-lg border border-zen-border bg-zen-elevated text-left hover:border-zen-accent transition"
                >
                  <div className="font-semibold text-zen-text">❄️ {t.nordTheme}</div>
                  <div className="text-[10px] text-zen-subtle">{t.nordDescription}</div>
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-3.5 border-t border-zen-border flex items-center justify-end gap-2 bg-zen-surface">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg text-xs text-zen-muted hover:text-zen-text transition"
          >
            {t.close}
          </button>
          {activeTab === "plugins" ? (
            <button onClick={handleSavePreferences} className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-zen-accent text-black">{savedSuccess ? t.saved : t.save}</button>
          ) : activeTab === "byok" ? (
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-medium bg-zen-accent hover:bg-zen-accentHover text-black font-semibold transition disabled:opacity-50"
            >
              {savedSuccess ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>{t.saved}</span>
                </>
              ) : (
                <span>{t.save}</span>
              )}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
};
