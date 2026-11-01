import { Teams } from './teams';
export const dynamic='force-dynamic';
export default function Page() {
  return <Teams google={!!(process.env.NEON_GOOGLE_CLIENT_ID && process.env.NEON_GOOGLE_CLIENT_SECRET)} github={!!(process.env.NEON_GITHUB_CLIENT_ID && process.env.NEON_GITHUB_CLIENT_SECRET)}/>;
}
