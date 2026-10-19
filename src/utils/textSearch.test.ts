import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { matchesSearchText, normalizeSearchText } from "./textSearch.ts";

test("normalizes French diacritics and casing without changing accented display text", () => {
  strictEqual(normalizeSearchText("Épinglés"), "epingles");
  strictEqual(matchesSearchText(["Message envoyé"], "envoye"), true);
  strictEqual(matchesSearchText(["Message envoye"], "envoyé"), true);
  strictEqual(matchesSearchText(["Boîte de réception"], "boite"), true);
});

test("search remains partial, case-insensitive, and safe for empty queries", () => {
  strictEqual(matchesSearchText(["Réunion urgente"], "URG"), true);
  strictEqual(matchesSearchText(["Réunion urgente"], ""), true);
  strictEqual(matchesSearchText(["Réunion urgente"], "inbox"), false);
});

test("normalizes common Latin diacritics while preserving non-Latin letters", () => {
  strictEqual(normalizeSearchText("Crème brûlée"), "creme brulee");
  strictEqual(normalizeSearchText("東京"), "東京");
});
