import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PREFERENCES, normalizePreferences, readPreferences, writePreferences } from "./preferences.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

test("preferences default to French with supported built-in modules enabled", () => {
  deepStrictEqual(normalizePreferences({ language: "de", modules: { aiTriage: false } }), {
    language: "fr", modules: { aiTriage: false, emailTags: true, customThemes: true },
  });
});

test("preferences persist and restore language and module toggles", () => {
  const storage = memoryStorage();
  const preferences = { language: "en" as const, modules: { aiTriage: false, emailTags: true, customThemes: false } };
  writePreferences(preferences, storage);
  deepStrictEqual(readPreferences(storage), preferences);
});

test("preferences recover safely from corrupt storage and retain French defaults", () => {
  deepStrictEqual(readPreferences(memoryStorage({ auramail_preferences: "{" })), DEFAULT_PREFERENCES);
  strictEqual(readPreferences(memoryStorage({ auramail_preferences: JSON.stringify({ language: "en" }) })).language, "en");
});
