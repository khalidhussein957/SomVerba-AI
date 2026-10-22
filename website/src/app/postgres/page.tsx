import { MigrationWorkspace } from "./workspace";
export const dynamic = "force-dynamic";
export default function PostgresPage() {
  if (process.env.NEON_MIGRATION_ENABLED !== "true") return <main className="p-8">The migration workspace is not enabled.</main>;
  return <MigrationWorkspace google={!!(process.env.NEON_GOOGLE_CLIENT_ID && process.env.NEON_GOOGLE_CLIENT_SECRET)} github={!!(process.env.NEON_GITHUB_CLIENT_ID && process.env.NEON_GITHUB_CLIENT_SECRET)} />;
}
