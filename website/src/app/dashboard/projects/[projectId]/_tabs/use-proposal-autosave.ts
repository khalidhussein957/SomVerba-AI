"use client";
import { useMutation } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { ProposalDraftValue } from "@convex/proposalDraft";
import type { DraftRecovery } from "@/lib/proposal-storage";
import { useDraftAutosave } from "../../../../../lib/use-draft-autosave";

export function useProposalAutosave(projectId: Id<"academicProjects">, userId: string, server: DraftRecovery | undefined, fallback: ProposalDraftValue) {
  const save = useMutation(api.academicProjects.saveProposalDraft);
  return useDraftAutosave(projectId, userId, server, fallback, save);
}
