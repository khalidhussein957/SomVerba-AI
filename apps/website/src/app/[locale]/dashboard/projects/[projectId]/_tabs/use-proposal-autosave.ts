"use client";
import { useMutation } from "@/lib/postgres/project-api";
import { api } from "@/lib/postgres/project-api";
import type { Id } from "@/lib/postgres/ids";
import type { ProposalDraftValue } from "../../../../../../../../../shared/proposal-draft";
import type { DraftRecovery } from "@/lib/proposal-storage";
import { useDraftAutosave } from "../../../../../../lib/use-draft-autosave";

export function useProposalAutosave(projectId: Id<"academicProjects">, userId: string, server: DraftRecovery | undefined, fallback: ProposalDraftValue) {
  const save = useMutation(api.academicProjects.saveProposalDraft);
  return useDraftAutosave(projectId, userId, server, fallback, save);
}
