import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ar } from "./locales/ar";
import { bn } from "./locales/bn";
import { en } from "./locales/en";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { hi } from "./locales/hi";
import { pt } from "./locales/pt";
import { ru } from "./locales/ru";
import { ur } from "./locales/ur";
import { zhCN } from "./locales/zh-CN";
import {
  SUPPORTED_LOCALES,
  type LocaleCode,
  type LocaleMeta,
  type LocalePreference,
  type PartialTranslationDict,
  type TextDirection,
  type TranslationKey,
} from "./types";

const STORAGE_KEY = "auramail-locale";

const DICTIONARIES: Record<LocaleCode, PartialTranslationDict> = {
  en,
  "zh-CN": zhCN,
  hi,
  es,
  fr,
  ar,
  bn,
  pt,
  ru,
  ur,
};

const VALID_LOCALE_CODES = new Set<LocaleCode>(SUPPORTED_LOCALES.map((l) => l.code));

export function isSupportedLocale(value: string | null | undefined): value is LocaleCode {
  return Boolean(value && VALID_LOCALE_CODES.has(value as LocaleCode));
}

export function mapRawLocaleToSupported(raw: string | undefined | null): LocaleCode | null {
  if (!raw) return null;
  const normalized = raw.trim().replace(/_/g, "-").toLowerCase();
  if (!normalized) return null;

  if (normalized === "zh-cn" || normalized === "zh-hans" || normalized.startsWith("zh-sg") || normalized === "zh") {
    return "zh-CN";
  }
  const base = normalized.split("-")[0];
  switch (base) {
    case "en":
      return "en";
    case "zh":
      return "zh-CN";
    case "hi":
      return "hi";
    case "es":
      return "es";
    case "fr":
      return "fr";
    case "ar":
      return "ar";
    case "bn":
      return "bn";
    case "pt":
      return "pt";
    case "ru":
      return "ru";
    case "ur":
      return "ur";
    default:
      return null;
  }
}

export function detectSystemLocale(): LocaleCode {
  if (typeof navigator === "undefined") return "en";
  const candidates = [
    ...(Array.isArray(navigator.languages) ? navigator.languages : []),
    navigator.language,
  ];
  for (const candidate of candidates) {
    const mapped = mapRawLocaleToSupported(candidate);
    if (mapped) return mapped;
  }
  return "en";
}

function readStoredPreference(): LocalePreference {
  if (typeof window === "undefined") return "en";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "auto" || isSupportedLocale(saved)) {
      return saved;
    }
  } catch {
    // ignore storage access errors
  }
  return "en";
}

export function getLocaleMeta(code: LocaleCode): LocaleMeta {
  return SUPPORTED_LOCALES.find((l) => l.code === code) ?? SUPPORTED_LOCALES[0];
}

export type TranslateFn = (
  key: TranslationKey,
  params?: Record<string, string | number>,
) => string;

export function translateForLocale(
  locale: LocaleCode,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const template =
    DICTIONARIES[locale]?.[key] ??
    DICTIONARIES.en[key] ??
    DICTIONARIES.fr[key] ??
    key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, token: string) =>
    params[token] !== undefined ? String(params[token]) : `{${token}}`,
  );
}

interface I18nContextValue {
  locale: LocaleCode;
  preference: LocalePreference;
  setPreference: (next: LocalePreference) => void;
  systemLocale: LocaleCode;
  dir: TextDirection;
  locales: readonly LocaleMeta[];
  t: TranslateFn;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<LocalePreference>(readStoredPreference);
  const systemLocale = useMemo(() => detectSystemLocale(), []);
  const locale: LocaleCode = preference === "auto" ? systemLocale : preference;
  const meta = useMemo(() => getLocaleMeta(locale), [locale]);
  const dir: TextDirection = meta.dir;

  const setPreference = useCallback((next: LocalePreference) => {
    setPreferenceState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage access errors
    }
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    document.documentElement.dataset.dir = dir;
  }, [locale, dir]);

  const t: TranslateFn = useCallback(
    (key, params) => translateForLocale(locale, key, params),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      preference,
      setPreference,
      systemLocale,
      dir,
      locales: SUPPORTED_LOCALES,
      t,
    }),
    [locale, preference, setPreference, systemLocale, dir, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return ctx;
}

const SECTION_KEY_MAP: Record<string, TranslationKey> = {
  Accueil: "nav.home",
  "Boîte de réception": "nav.inbox",
  Échéances: "nav.deadlines",
  Calendrier: "nav.calendar",
  "Triage IA": "nav.triage",
  Favoris: "nav.starred",
  "En attente": "nav.snoozed",
  Envoyés: "nav.sent",
  Brouillons: "nav.drafts",
  Archives: "nav.archive",
  Spam: "nav.spam",
  Corbeille: "nav.trash",
  Paramètres: "nav.settings",
  Contacts: "nav.contacts",
};

export function getSectionLabel(section: string, t: TranslateFn): string {
  const key = SECTION_KEY_MAP[section];
  return key ? t(key) : section;
}

const SETTINGS_TAB_KEY_MAP: Record<string, TranslationKey> = {
  Compte: "settings.tab.account",
  "Aura IA": "settings.tab.ai",
  "Tags & règles": "settings.tab.tags",
  Apparence: "settings.tab.appearance",
  Notifications: "settings.tab.notifications",
  Confidentialité: "settings.tab.privacy",
};

export function getSettingsTabLabel(tab: string, t: TranslateFn): string {
  const key = SETTINGS_TAB_KEY_MAP[tab];
  return key ? t(key) : tab;
}

export { SUPPORTED_LOCALES } from "./types";
export type { LocaleCode, LocaleMeta, LocalePreference, TextDirection, TranslationKey } from "./types";
