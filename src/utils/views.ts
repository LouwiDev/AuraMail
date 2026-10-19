import type { AITriage, Email, EmailCategory } from "../types";

export type AiView = "ai_urgent" | "ai_action" | "ai_review";

export function matchesAiView(email: Pick<Email, "triage">, view: AiView): boolean {
  const triage = email.triage;
  if (view === "ai_review") return !triage || triage.categoryConfidence === "needs_review" || !triage.category;
  if (!triage || triage.categoryConfidence !== "reliable") return false;
  return view === "ai_urgent" ? triage.category === "urgent" : triage.category === "action_required";
}

export function shouldAutoApplyTriage(triage: Pick<AITriage, "category" | "categoryConfidence">): boolean {
  return triage.categoryConfidence === "reliable" && !!triage.category;
}

export function triageBadgeState(triage?: AITriage): { category?: EmailCategory; priority?: AITriage["priorityScore"]; categoryNeedsReview: boolean; priorityNeedsReview: boolean } {
  if (!triage) return { categoryNeedsReview: true, priorityNeedsReview: true };
  return {
    category: triage.category,
    priority: triage.priorityScore,
    categoryNeedsReview: triage.categoryConfidence === "needs_review" || !triage.category,
    priorityNeedsReview: triage.priorityConfidence === "needs_review" || !triage.priorityScore,
  };
}
