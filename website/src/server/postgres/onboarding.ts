import type { Pool } from "pg";
import { workspaceAccess } from "./workspaces";

/** Read actual completed work; visiting a page never completes a milestone. */
export async function onboardingStatus(
  db: Pool,
  userId: string,
  workspaceId: string,
) {
  await workspaceAccess(db, userId, workspaceId);
  return (
    await db.query(
      `SELECT
    EXISTS(SELECT 1 FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id
      WHERE coalesce(d.workspace_id,p.workspace_id)=$1 AND d.created_by=$2 AND NOT d.archived) AS document,
    EXISTS(SELECT 1 FROM sv_sources WHERE workspace_id=$1 AND created_by=$2) AS source,
    EXISTS(SELECT 1 FROM sv_chat_messages m JOIN sv_conversations c ON c.id=m.conversation_id
      WHERE c.user_id=$2 AND m.role='assistant') AS chat,
    (EXISTS(SELECT 1 FROM sv_ai_requests WHERE workspace_id=$1 AND user_id=$2
      AND status='completed' AND feature IN ('grammar','project-review'))
     OR EXISTS(SELECT 1 FROM sv_comment_threads t JOIN sv_documents d ON d.id=t.document_id
       LEFT JOIN sv_projects p ON p.id=d.project_id
       WHERE coalesce(d.workspace_id,p.workspace_id)=$1 AND t.author_id=$2)) AS review`,
      [workspaceId, userId],
    )
  ).rows[0] as {
    document: boolean;
    source: boolean;
    chat: boolean;
    review: boolean;
  };
}
