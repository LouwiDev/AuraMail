import React from "react";
import { AITriage, EmailCategory, PriorityScore, Workspace } from "../../types";

interface TriageProposalEditorProps {
  proposal: AITriage;
  workspaces: Workspace[];
  onChange: (proposal: AITriage) => void;
}

const CATEGORIES: { value: EmailCategory; label: string }[] = [
  { value: "urgent", label: "Urgent" },
  { value: "action_required", label: "Action requise" },
  { value: "newsletter", label: "Newsletter" },
  { value: "receipt", label: "Reçu / facture" },
  { value: "low_priority", label: "Basse priorité" },
];

export const TriageProposalEditor: React.FC<TriageProposalEditorProps> = ({
  proposal,
  workspaces,
  onChange,
}) => (
  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
    <label className="text-[11px] text-zen-muted">
      Catégorie{proposal.categoryConfidence === "needs_review" && " · à vérifier"}
      <select
        aria-label="Catégorie proposée par l’IA"
        value={proposal.category || ""}
        onChange={(event) => {
          const category = event.target.value as EmailCategory | "";
          onChange({
            ...proposal,
            category: category || undefined,
            categoryConfidence: category === proposal.category
              ? proposal.categoryConfidence
              : category ? "reliable" : "needs_review",
          });
        }}
        className="mt-1 w-full rounded border border-zen-border bg-zen-bg px-2 py-1.5 text-zen-text"
      >
        <option value="">À choisir</option>
        {CATEGORIES.map((category) => (
          <option key={category.value} value={category.value}>{category.label}</option>
        ))}
      </select>
    </label>
    <label className="text-[11px] text-zen-muted">
      Priorité{proposal.priorityConfidence === "needs_review" && " · à vérifier"}
      <select
        aria-label="Priorité proposée par l’IA"
        value={proposal.priorityScore ?? ""}
        onChange={(event) => {
          const score = event.target.value ? Number(event.target.value) as PriorityScore : undefined;
          onChange({
            ...proposal,
            priorityScore: score,
            priorityConfidence: score === proposal.priorityScore
              ? proposal.priorityConfidence
              : score ? "reliable" : "needs_review",
          });
        }}
        className="mt-1 w-full rounded border border-zen-border bg-zen-bg px-2 py-1.5 text-zen-text"
      >
        <option value="">À choisir</option>
        {[1, 2, 3, 4, 5].map((score) => <option key={score} value={score}>{score}/5</option>)}
      </select>
    </label>
    <label className="text-[11px] text-zen-muted">
      Workspace{proposal.workspaceConfidence === "needs_review" && " · à vérifier"}
      <select
        aria-label="Workspace proposé par l’IA"
        value={proposal.assignedWorkspaceId || ""}
        onChange={(event) => {
          const workspaceId = event.target.value || undefined;
          onChange({
            ...proposal,
            assignedWorkspaceId: workspaceId,
            workspaceConfidence: workspaceId === proposal.assignedWorkspaceId
              ? proposal.workspaceConfidence
              : workspaceId ? "reliable" : "needs_review",
          });
        }}
        className="mt-1 w-full rounded border border-zen-border bg-zen-bg px-2 py-1.5 text-zen-text"
      >
        <option value="">Aucun / à choisir</option>
        {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
      </select>
    </label>
    <label className="sm:col-span-3 text-[11px] text-zen-muted">
      Résumé
      <textarea
        aria-label="Résumé proposé par l’IA"
        value={proposal.summary}
        onChange={(event) => onChange({ ...proposal, summary: event.target.value })}
        rows={2}
        className="mt-1 w-full resize-y rounded border border-zen-border bg-zen-bg px-2 py-1.5 text-xs text-zen-text"
      />
    </label>
  </div>
);
