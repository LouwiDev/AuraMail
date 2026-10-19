import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { AITriage, Email } from "../types";
import { matchesAiView, shouldAutoApplyTriage, triageBadgeState } from "./views.ts";

const triage = (overrides: Partial<AITriage> = {}): AITriage => ({
  category: "urgent", categoryConfidence: "reliable", priorityScore: undefined,
  priorityConfidence: "needs_review", summary: "Résumé", reasoning: "Raison", evidence: [],
  suggestedQuickReplies: [], workspaceConfidence: "needs_review", ...overrides,
});
const email = (value?: AITriage): Pick<Email, "triage"> => ({ triage: value });

test("a reliable category auto-applies even if priority and workspace need review", () => {
  strictEqual(shouldAutoApplyTriage(triage()), true);
  strictEqual(matchesAiView(email(triage()), "ai_urgent"), true);
  strictEqual(matchesAiView(email(triage()), "ai_review"), false);
  deepStrictEqual(triageBadgeState(triage()), {
    category: "urgent", priority: undefined, categoryNeedsReview: false, priorityNeedsReview: true,
  });
});

test("uncertain category stays in review and never appears as a reliable category", () => {
  const uncertain = triage({ category: undefined, categoryConfidence: "needs_review" });
  strictEqual(shouldAutoApplyTriage(uncertain), false);
  strictEqual(matchesAiView(email(uncertain), "ai_review"), true);
  strictEqual(matchesAiView(email(uncertain), "ai_urgent"), false);
  strictEqual(matchesAiView(email(undefined), "ai_review"), true);
});

test("action view only includes confidently categorized action mail", () => {
  strictEqual(matchesAiView(email(triage({ category: "action_required" })), "ai_action"), true);
  strictEqual(matchesAiView(email(triage({ category: "action_required", categoryConfidence: "needs_review" })), "ai_action"), false);
});
