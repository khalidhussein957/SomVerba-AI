import { DocumentsWorkspace } from "./workspace";
export const dynamic = "force-dynamic";
export default function DocumentsPage() {
  return <DocumentsWorkspace google={!!(process.env.NEON_GOOGLE_CLIENT_ID && process.env.NEON_GOOGLE_CLIENT_SECRET)}
    github={!!(process.env.NEON_GITHUB_CLIENT_ID && process.env.NEON_GITHUB_CLIENT_SECRET)} />;
}
