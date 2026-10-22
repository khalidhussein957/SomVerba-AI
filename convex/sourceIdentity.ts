import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { sourceKey, validDoi } from "./researchMetadata";

export function identityPatch(row: Pick<Doc<"researchSources">, "doi" | "origin" | "externalId">) {
  const doi = validDoi(row.doi) ?? row.doi;
  const externalId = row.externalId?.trim() || undefined;
  return { doi, externalId, sourceKey: sourceKey(row.origin, externalId, doi), identityVersion: 1 };
}

// Upgrade small scopes in the saving transaction. Large legacy libraries must
// run the bounded backfill first; never silently insert a possible duplicate.
export async function prepareSourceScope(ctx: MutationCtx, workspaceId: Id<"workspaces">, documentId?: Id<"documents">) {
  const legacy = await ctx.db.query("researchSources")
    .withIndex("by_workspace_document_identityVersion", q => q.eq("workspaceId", workspaceId)
      .eq("documentId", documentId).eq("identityVersion", undefined)).take(101);
  if (legacy.length > 100) throw new ConvexError("Source identifiers need migration. Run researchSources.backfillIdentifiers before saving or importing.");
  for (const row of legacy) await ctx.db.patch(row._id, identityPatch(row));
}

export async function findSource(ctx: MutationCtx, args: {
  workspaceId: Id<"workspaces">; documentId?: Id<"documents">;
  doi?: string; origin?: Doc<"researchSources">["origin"]; externalId?: string;
}) {
  const byDoi = args.doi ? await ctx.db.query("researchSources")
    .withIndex("by_workspaceId_and_documentId_and_doi", q => q.eq("workspaceId", args.workspaceId)
      .eq("documentId", args.documentId).eq("doi", args.doi)).first() : null;
  const byProvider = args.externalId && args.origin && !["manual", "upload"].includes(args.origin)
    ? await ctx.db.query("researchSources")
      .withIndex("by_workspace_document_origin_externalId", q => q.eq("workspaceId", args.workspaceId)
        .eq("documentId", args.documentId).eq("origin", args.origin).eq("externalId", args.externalId)).first()
    : null;
  if (byProvider && args.doi && byProvider.doi && args.doi !== byProvider.doi) {
    throw new ConvexError("Provider identifier conflicts with the saved DOI");
  }
  if (byDoi && byProvider && byDoi._id !== byProvider._id) {
    throw new ConvexError("DOI and provider identifier match different saved sources; reconcile them before saving");
  }
  return byDoi ?? byProvider;
}
