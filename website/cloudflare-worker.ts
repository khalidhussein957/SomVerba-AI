// OpenNext generates this module during build:worker.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- Module exists only after the adapter build; both clean and built checkouts must typecheck.
// @ts-ignore Generated output is intentionally not committed.
import handler from './.open-next/worker.js';

const worker = {
  async fetch(request: Request, env: { API: { fetch(request: Request): Promise<Response> } }, context: unknown) {
    const path = new URL(request.url).pathname;
    if (path === '/api/postgres' || path.startsWith('/api/postgres/')) {
      if (!env.API) return new Response('API service is not configured', { status: 503 });
      // Same-origin forwarding preserves cookies, Origin validation and streamed bodies.
      return env.API.fetch(request);
    }
    return handler.fetch(request, env, context);
  },
};
export default worker;
