import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { database } from "../src/server/postgres/db";
import { inspectSnapshot, stageSnapshot, importProposalProject } from "../src/server/postgres/import-snapshot";

const { values } = parseArgs({ options: {
  directory: { type: "string" }, source: { type: "string" }, digest: { type: "string" },
  apply: { type: "boolean" }, project: { type: "string" }, identities: { type: "string" },
} });
if (!values.directory || !values.source) throw new Error("Provide --directory for an extracted snapshot and --source for its deployment name");
const manifest = await inspectSnapshot(values.directory, values.source);
// Only counts, paths and hashes; never print user rows, passwords or file contents.
console.log(JSON.stringify(manifest, null, 2));
if (!values.apply) console.log("Dry run only. Review counts and digest. Staging requires --apply --digest <reviewed digest>.");
else {
  if (!values.digest) throw new Error("Provide the reviewed --digest");
  const target = new URL(process.env.NEON_DATABASE_URL ?? "");
  console.log(`Import target: ${target.hostname}${target.pathname}`);
  const db = database();
  try {
    await stageSnapshot(db, values.directory, values.source, values.digest);
    console.log("Every snapshot file staged and verified. Staging does not activate application records.");
    if (values.project) {
      if (!values.identities) throw new Error("Project activation requires --identities with an explicit legacy-user-ID to verified Better Auth user-ID mapping");
      const identities = z.record(z.string(), z.string().min(1)).parse(JSON.parse(await readFile(values.identities, "utf8")));
      console.log(await importProposalProject(db, manifest.digest, values.project, identities));
    }
  } finally { await db.end(); }
}
