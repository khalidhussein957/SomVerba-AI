import { getCloudflareContext } from '@opennextjs/cloudflare';
import { postgresAuth } from './auth';

/** Cloudflare SSR uses the same authentication service as browser requests. */
export async function serverSession(headers: Headers) {
  let env: { API?: { fetch(request: Request): Promise<Response> }; NEON_AUTH_URL?: string } | undefined;
  let cloudflare = false;
  try {
    env = getCloudflareContext().env as typeof env;
    cloudflare = true;
  } catch {
    // Standard Next.js development and local regression tests have no Worker context.
  }
  if (!env && process.env.SOMVERBA_API_ORIGIN) {
    const origin = new URL(process.env.SOMVERBA_API_ORIGIN);
    if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Invalid API origin');
    env = { API: { fetch: request => fetch(new Request(new URL(new URL(request.url).pathname, origin), request)) }, NEON_AUTH_URL: process.env.NEON_AUTH_URL };
  }
  if (!env) return postgresAuth().api.getSession({ headers });
  if (!env.API || !env.NEON_AUTH_URL) throw new Error('Configure API binding and NEON_AUTH_URL for web SSR');
  const forwarded = new Headers();
  const cookie = headers.get('cookie');
  if (cookie) forwarded.set('cookie', cookie);
  // This header is authoritative only at Cloudflare ingress, never on local Node.
  const clientIp = cloudflare ? headers.get('cf-connecting-ip') : null;
  if (clientIp) forwarded.set('cf-connecting-ip', clientIp);
  const response = await env.API.fetch(new Request(new URL('/api/postgres/auth/get-session', env.NEON_AUTH_URL), { headers: forwarded }));
  if (!response.ok) throw new Error('Session service unavailable');
  return await response.json() as Awaited<ReturnType<ReturnType<typeof postgresAuth>['api']['getSession']>>;
}
