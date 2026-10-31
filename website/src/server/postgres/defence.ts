import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { integer, draftInput } from "../../lib/postgres/contracts";
import type { DefenceState } from "../../lib/postgres/contracts";
import { access } from "./projects";
import { ApiError, transaction } from "./db";
import {editorFiles} from './editor-files';

const revisionInput = z.object({ expectedRevision: integer }).strict();
const resultsStart = (count: number) => count === 5 ? 3 : 4;
const noGaps = (text: string) => {
  if (!text.trim() || /\[\s*EVIDENCE\s+NEEDED\s*\]/i.test(text))
    throw new ApiError(400, "Write the chapter and resolve every [EVIDENCE NEEDED] marker before approval");
};
async function state(tx: Pool | PoolClient, id: string) {
  return (await tx.query("SELECT revision,confirmed_plan,evidence,completed FROM sv_projects WHERE id=$1", [id])).rows[0];
}
async function invalidate(tx: PoolClient, id: string, from = 0) {
  await tx.query("UPDATE sv_chapters SET approved_by=NULL,approved_at=NULL WHERE project_id=$1 AND position >= $2", [id, from]);
  await tx.query("UPDATE sv_projects SET revision=revision+1,completed=false,updated_at=now() WHERE id=$1", [id]);
}
async function evidenceReady(tx: PoolClient, id: string) {
  const row = await state(tx, id);
  if (!row.evidence?.analysis?.trim()) throw new ApiError(400, "Record real research evidence and analysis before results");
  const report = (await tx.query("SELECT id FROM sv_research_reports WHERE project_id=$1 AND id=$2 AND sha256=$3",
    [id, row.evidence.reportId, row.evidence.sha256])).rows[0];
  if (!report) throw new ApiError(400, "Research evidence is missing or changed");
}
async function ready(tx: PoolClient, id: string, position: number, count: number) {
  if (!(await state(tx, id)).confirmed_plan) throw new ApiError(400, "Confirm the research plan first");
  if (position >= count) throw new ApiError(404, "Chapter not found");
  const pending = await tx.query("SELECT position FROM sv_chapters WHERE project_id=$1 AND position<$2 AND approved_at IS NULL", [id, position]);
  if (pending.rowCount) throw new ApiError(400, "Approve preceding chapters before continuing");
  if (position >= resultsStart(count)) await evidenceReady(tx, id);
}

export async function saveChapterTransaction(tx:PoolClient,userId:string,id:string,input:{expectedRevision:number;position:number;content:string}) {
  const project=await access(tx,userId,id,true);
  if(project.revision!==input.expectedRevision)throw new ApiError(409,'The book changed. Review the latest content before continuing');
  await ready(tx,id,input.position,project.chapters);
  await invalidate(tx,id,input.position);
  await tx.query('UPDATE sv_chapters SET content=$3 WHERE project_id=$1 AND position=$2',[id,input.position,input.content]);
  return {saved:true};
}
export function defenceService(db: Pool) {
  async function write<T>(userId: string, id: string, revision: number, work: (tx: PoolClient, chapters: number) => Promise<T>) {
    return transaction(db, async tx => {
      const project = await access(tx, userId, id, true);
      if (project.revision !== revision) throw new ApiError(409, "The book changed. Review the latest content before continuing");
      return work(tx, project.chapters);
    });
  }
  return {
    async report(userId: string, id: string, reportId: string) {
      return transaction(db, async tx => {
        await access(tx, userId, id);
        const report = (await tx.query("SELECT id,name,content,sha256 FROM sv_research_reports WHERE project_id=$1 AND id=$2", [id, reportId])).rows[0];
        if (!report) throw new ApiError(404, "Research report not found");
        return report;
      });
    },
    async get(userId: string, id: string): Promise<DefenceState> {
      return transaction(db, async tx => {
        // A shared project lock keeps the revision and chapter list consistent.
        await access(tx, userId, id);
        await tx.query("SELECT id FROM sv_projects WHERE id=$1 FOR SHARE", [id]);
        return { ...await state(tx, id),
          chapters: (await tx.query("SELECT position,title,content,approved_by,approved_at FROM sv_chapters WHERE project_id=$1 ORDER BY position", [id])).rows,
          reports: (await tx.query("SELECT id,name,sha256,created_at FROM sv_research_reports WHERE project_id=$1 ORDER BY created_at DESC", [id])).rows };
      });
    },
    async confirm(userId: string, id: string, raw: unknown) {
      const input = revisionInput.extend({ expectedDraftVersion: integer, reviewed: z.literal(true) }).parse(raw);
      return write(userId, id, input.expectedRevision, async tx => {
        const row = await access(tx, userId, id);
        if (!row.draft || row.draft_version !== input.expectedDraftVersion) throw new ApiError(409, "Save and review the latest proposal draft first");
        const plan = draftInput.parse(row.draft);
        if (!plan.methodology.trim() || plan.pairs.some(p => !p.objective.trim() || !p.question.trim() || /[\r\n]/.test(p.objective + p.question)) ||
            plan.chapterTitles.length !== row.chapters || plan.chapterTitles.some(t => !t.trim())) throw new ApiError(400, "Complete objectives, paired questions, methodology, and chapter titles");
        await invalidate(tx, id);
        for (let i = 0; i < row.chapters; i++) await tx.query(`INSERT INTO sv_chapters(project_id,position,title) VALUES($1,$2,$3)
          ON CONFLICT(project_id,position) DO UPDATE SET title=EXCLUDED.title`, [id, i, plan.chapterTitles[i].trim()]);
        await tx.query("UPDATE sv_projects SET confirmed_plan=$2::jsonb,evidence=NULL WHERE id=$1", [id, JSON.stringify(plan)]);
        return { confirmed: true };
      });
    },
    async saveChapter(userId: string, id: string, raw: unknown) {
      const input = revisionInput.extend({ position: z.number().int().min(0).max(6), content: z.string().max(100000) }).parse(raw);
      return write(userId, id, input.expectedRevision, async (tx, count) => {
        await ready(tx, id, input.position, count);
        await invalidate(tx, id, input.position);
        await tx.query("UPDATE sv_chapters SET content=$3 WHERE project_id=$1 AND position=$2", [id, input.position, input.content]);
        return { saved: true };
      });
    },
    async approve(userId: string, id: string, raw: unknown) {
      const input = revisionInput.extend({ position: z.number().int().min(0).max(6), reviewed: z.literal(true) }).parse(raw);
      return write(userId, id, input.expectedRevision, async (tx, count) => {
        await ready(tx, id, input.position, count);
        const chapter = (await tx.query("SELECT content FROM sv_chapters WHERE project_id=$1 AND position=$2", [id, input.position])).rows[0];
        if (!chapter) throw new ApiError(404, "Chapter not found");
        noGaps(chapter.content);
        await tx.query("UPDATE sv_chapters SET approved_by=$3,approved_at=now() WHERE project_id=$1 AND position=$2", [id, input.position, userId]);
        await tx.query("UPDATE sv_projects SET revision=revision+1,updated_at=now() WHERE id=$1", [id]);
        return { approved: true };
      });
    },
    async uploadReport(userId: string, id: string, raw: unknown) {
      const input = z.object({ name: z.string().trim().min(1).max(200), content: z.string().min(1).max(500000).refine(text => !!text.trim() && !text.includes("\0")) }).strict().parse(raw);
      const project=await access(db,userId,id,true),files=editorFiles(db);
      const uploadUrl=await files.begin(userId,'research',{workspaceId:project.workspace_id},true);
      const token=new URL(uploadUrl,'http://internal').searchParams.get('token')!;
      const uploaded=await files.upload(userId,token,new Request('http://internal',{method:'POST',headers:{'content-type':'text/plain'},body:input.content}));
      return transaction(db, async tx => {
        await access(tx, userId, id, true);
        const reportId = crypto.randomUUID();
        const sha256 = createHash("sha256").update(input.content).digest("hex");
        await tx.query("UPDATE sv_editor_uploads SET state='done',name=$2,import_expires_at=NULL WHERE id=$1",[uploaded.storageId,input.name]);
        await tx.query("INSERT INTO sv_research_reports(id,project_id,uploaded_by,name,content,sha256,original_file_id) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [reportId, id, userId, input.name, input.content, sha256,uploaded.storageId]);
        return { id: reportId, sha256 };
      });
    },
    async recordEvidence(userId: string, id: string, raw: unknown) {
      const input = revisionInput.extend({ reportId: z.string().min(1), analysis: z.string().trim().min(1).max(12000), attested: z.literal(true) }).parse(raw);
      return write(userId, id, input.expectedRevision, async (tx, count) => {
        if (!(await state(tx, id)).confirmed_plan) throw new ApiError(400, "Confirm the research plan first");
        const report = (await tx.query("SELECT sha256 FROM sv_research_reports WHERE id=$1 AND project_id=$2", [input.reportId, id])).rows[0];
        if (!report) throw new ApiError(404, "Research report not found");
        await invalidate(tx, id, resultsStart(count));
        await tx.query("UPDATE sv_projects SET evidence=$2::jsonb WHERE id=$1", [id, JSON.stringify({ reportId: input.reportId, sha256: report.sha256,
          analysis: input.analysis, confirmedBy: userId, confirmedAt: new Date().toISOString() })]);
        return { saved: true };
      });
    },
    async prepare(userId: string, id: string, raw: unknown) {
      const input = revisionInput.parse(raw);
      return write(userId, id, input.expectedRevision, async (tx, count) => {
        await ready(tx, id, count - 1, count);
        await evidenceReady(tx, id);
        const chapters = (await tx.query("SELECT * FROM sv_chapters WHERE project_id=$1 ORDER BY position", [id])).rows;
        if (chapters.length !== count || chapters.some(c => !c.approved_at)) throw new ApiError(400, "Approve every chapter before preparing the book");
        for (const chapter of chapters) noGaps(chapter.content);
        const project = await access(tx, userId, id);
        await tx.query("UPDATE sv_projects SET completed=true,updated_at=now() WHERE id=$1", [id]);
        return { text: [project.title, ...chapters.map(c => `Chapter ${c.position + 1}: ${c.title}\n\n${c.content}`)].join("\n\n") };
      });
    },
  };
}
