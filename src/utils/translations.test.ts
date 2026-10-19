import { deepStrictEqual, notStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { getTranslations, translations } from "./translations.ts";

test("French and English translation tables expose the same keys", () => {
  const frenchKeys = Object.keys(translations.fr).sort();
  const englishKeys = Object.keys(translations.en).sort();
  deepStrictEqual(englishKeys, frenchKeys);
});

test("translation values keep the same shape across languages", () => {
  const frenchTable = translations.fr as Record<string, unknown>;
  const englishTable = translations.en as Record<string, unknown>;
  for (const key of Object.keys(frenchTable)) {
    const frenchValue = frenchTable[key];
    const englishValue = englishTable[key];
    strictEqual(typeof englishValue, typeof frenchValue, key);
    if (typeof frenchValue === "function") {
      const frenchResult = (frenchValue as (count: number) => string)(2);
      const englishResult = (englishValue as (count: number) => string)(2);
      strictEqual(typeof englishResult, "string", key);
      notStrictEqual(englishResult, "", key);
      notStrictEqual(frenchResult, "", key);
    }
  }
});

test("language selection switches the settings labels", () => {
  const french = getTranslations("fr");
  const english = getTranslations("en");
  strictEqual(french.settingsTitle, "Paramètres AuraMail");
  strictEqual(english.settingsTitle, "AuraMail Settings");
  strictEqual(french.pluginsTab, "Modules intégrés");
  strictEqual(english.pluginsTab, "Built-in modules");
  notStrictEqual(french.language, english.language);
});
