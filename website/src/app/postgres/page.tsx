import { MigrationWorkspace } from "./workspace";
export const dynamic = "force-dynamic";
export default function PostgresPage() {
  return <MigrationWorkspace google={!!(process.env.NEON_GOOGLE_CLIENT_ID && process.env.NEON_GOOGLE_CLIENT_SECRET)} github={!!(process.env.NEON_GITHUB_CLIENT_ID && process.env.NEON_GITHUB_CLIENT_SECRET)} />;
}
