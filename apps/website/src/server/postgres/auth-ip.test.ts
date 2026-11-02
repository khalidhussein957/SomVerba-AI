// @vitest-environment node
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { expect, test, vi } from 'vitest';
import type { BetterAuthOptions } from 'better-auth';
import { createPostgresAuth } from './auth';

// Capture service configuration without starting Better Auth's database-schema probe.
vi.mock('better-auth', () => ({ betterAuth: (options: BetterAuthOptions) => ({ options }) }));

// Exercise the exact extractor bundled with the installed Better Auth version.
const requireAuth = createRequire(createRequire(import.meta.url).resolve('better-auth'));
const { getIP, createRateLimitKey } = await import(pathToFileURL(requireAuth.resolve('@better-auth/core/utils/ip')).href);

test('Worker auth isolates client buckets using Cloudflare IP and ignores spoofed forwarding headers', async () => {
  const pool = new Pool();
  try {
    const auth = createPostgresAuth(pool, { url: 'https://app.example', secret: 'a'.repeat(32), sendOtp: async () => {}, cloudflare: true });
    const options = auth.options;
    expect(options.advanced?.ipAddress?.ipAddressHeaders).toEqual(['cf-connecting-ip']);
    const first = getIP(new Headers({ 'cf-connecting-ip': '192.0.2.1', 'x-forwarded-for': '198.51.100.99', 'x-real-ip': '198.51.100.99' }), options);
    const second = getIP(new Headers({ 'cf-connecting-ip': '192.0.2.2', 'x-forwarded-for': '198.51.100.99' }), options);
    expect(first).toBe('192.0.2.1');
    expect(second).toBe('192.0.2.2');
    expect(createRateLimitKey(first, '/sign-in/email')).not.toBe(createRateLimitKey(second, '/sign-in/email'));
    expect(getIP(new Headers({ 'x-forwarded-for': '198.51.100.99' }), options)).not.toBe('198.51.100.99');
    expect(getIP(new Headers({ 'cf-connecting-ip': 'invalid', 'x-forwarded-for': '198.51.100.99' }), options)).not.toBe('198.51.100.99');
  } finally { await pool.end(); }
});

test('Node auth does not trust client-supplied proxy or Cloudflare headers', async () => {
  const pool = new Pool();
  try {
    const auth = createPostgresAuth(pool, { url: 'http://localhost:3000', secret: 'a'.repeat(32), sendOtp: async () => {} });
    expect(auth.options.advanced?.ipAddress?.ipAddressHeaders).toEqual([]);
    const headers = new Headers({ 'cf-connecting-ip': '192.0.2.1', 'x-forwarded-for': '198.51.100.99', 'x-real-ip': '198.51.100.99' });
    expect(getIP(headers, auth.options)).toBe(getIP(new Headers(), auth.options));
  } finally { await pool.end(); }
});

test('new-account creation marks onboarding pending without resetting an existing writing profile', async () => {
  const pool = new Pool();
  const query = vi.spyOn(pool, 'query').mockResolvedValue({rows: [], rowCount: 1} as never);
  try {
    const auth = createPostgresAuth(pool, {url: 'http://localhost:3000', secret: 'a'.repeat(32), sendOtp: async () => {}});
    const user = {id: 'new-writer', name: 'Writer', email: 'writer@example.test', emailVerified: false, createdAt: new Date(), updatedAt: new Date()};
    await auth.options.databaseHooks?.user?.create?.after?.(user);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain('ON CONFLICT(user_id) DO NOTHING');
    expect(query.mock.calls[0][0]).toContain('"onboardingStatus":"pending"');
    expect(query.mock.calls[0][1]).toEqual(['new-writer']);
  } finally {query.mockRestore(); await pool.end();}
});
