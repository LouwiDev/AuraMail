export type AppLanguage = "fr" | "en";

export interface BuiltInModules {
  aiTriage: boolean;
  emailTags: boolean;
  customThemes: boolean;
}

export interface AppPreferences {
  language: AppLanguage;
  modules: BuiltInModules;
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  language: "fr",
  modules: { aiTriage: true, emailTags: true, customThemes: true },
};

const STORAGE_KEY = "auramail_preferences";

export function normalizePreferences(value: unknown): AppPreferences {
  if (!value || typeof value !== "object") return DEFAULT_PREFERENCES;
  const input = value as Partial<AppPreferences>;
  const modules: Partial<BuiltInModules> = input.modules && typeof input.modules === "object" ? input.modules : {};
  return {
    language: input.language === "en" ? "en" : "fr",
    modules: {
      aiTriage: typeof modules.aiTriage === "boolean" ? modules.aiTriage : true,
      emailTags: typeof modules.emailTags === "boolean" ? modules.emailTags : true,
      customThemes: typeof modules.customThemes === "boolean" ? modules.customThemes : true,
    },
  };
}

export function readPreferences(storage: Pick<Storage, "getItem"> = localStorage): AppPreferences {
  try {
    const stored = storage.getItem(STORAGE_KEY);
    return stored ? normalizePreferences(JSON.parse(stored)) : DEFAULT_PREFERENCES;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function writePreferences(preferences: AppPreferences, storage: Pick<Storage, "setItem"> = localStorage): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(normalizePreferences(preferences)));
}
