// @vitest-environment node
import {afterEach, beforeEach, expect, test, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(), exchange: vi.fn(), revoke: vi.fn(), mint: vi.fn(),
  rewrite: vi.fn(), getSession: vi.fn(),
}));
vi.mock('./extension', () => ({extensionService: () => mocks}));
vi.mock('./ai', () => ({aiService: () => ({rewrite: mocks.rewrite})}));
vi.mock('./auth', () => ({postgresAuth: () => ({api: {getSession: mocks.getSession}})}));
vi.mock('./db', async importOriginal => ({...await importOriginal<typeof import('./db')>(), database: () => ({})}));
import {GET, OPTIONS, POST} from '../../app/api/postgres/extension/[...path]/route';
import {ApiError} from './db';

const token = 'a'.repeat(64), code = 'b'.repeat(64);
const input = {requestId: '39d25d6b-9142-4e3a-a1b6-90e7e8fbd8cd', text: 'Selected Word passage', intent: 'improve'};
const context = (path: string) => ({params: Promise.resolve({path: path.split('/')})});
function request(path: string, body?: unknown, authorization: string | null = `Bearer ${token}`) {
  return new Request(`https://app.example/api/postgres/extension/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {'Content-Type': 'application/json', origin: 'https://word.office.com', cookie: 'ambient-other-user=session', ...(authorization ? {authorization} : {})},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEON_AUTH_URL', 'https://app.example');
  mocks.authenticate.mockImplementation(async value => value === token ? {id: 'word-user', name: 'Student', email: 'student@example.test'} : null);
  mocks.getSession.mockResolvedValue({user: {id: 'cookie-user', emailVerified: true}});
});
afterEach(() => vi.unstubAllEnvs());

test('Word manual connection exchanges a one-time code without using ambient web cookies', async () => {
  mocks.exchange.mockResolvedValue({token, expiresAt: 12345});
  const response = await POST(request('exchange', {code, extensionId: null}, null), context('exchange'));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({token, expiresAt: 12345});
  expect(mocks.exchange).toHaveBeenCalledWith({code, extensionId: null});
  expect(mocks.getSession).not.toHaveBeenCalled();
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('access-control-allow-credentials')).toBeNull();
});

test('Word rewrite uses only bearer identity and passes the retry request ID to existing credit accounting', async () => {
  mocks.rewrite.mockResolvedValue({text: 'Reviewed passage', requestId: input.requestId});
  const response = await POST(request('rewrite', input), context('rewrite'));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({text: 'Reviewed passage', requestId: input.requestId});
  expect(mocks.rewrite).toHaveBeenCalledExactlyOnceWith('word-user', input);
  expect(mocks.getSession).not.toHaveBeenCalled();
});

test('Word receives a terminal retry code only for a confirmed AI failure', async () => {
  mocks.rewrite.mockRejectedValue(new ApiError(502, 'Provider unavailable', 'AI_REQUEST_FAILED'));
  const failed = await POST(request('rewrite', input), context('rewrite'));
  expect(failed.status).toBe(502);
  expect(await failed.json()).toEqual({error:'Provider unavailable',code:'AI_REQUEST_FAILED'});
  mocks.rewrite.mockRejectedValue(new ApiError(409, 'This request is still running'));
  const pending = await POST(request('rewrite', input), context('rewrite'));
  expect(await pending.json()).toEqual({error:'This request is still running'});
});

test('a web cookie cannot replace a missing, malformed or revoked Word bearer token', async () => {
  for (const authorization of [null, 'Bearer malformed', `Bearer ${'c'.repeat(64)}`]) {
    const response = await POST(request('rewrite', input, authorization), context('rewrite'));
    expect(response.status).toBe(401);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  }
  expect(mocks.rewrite).not.toHaveBeenCalled();
  expect(mocks.getSession).not.toHaveBeenCalled();
});

test('Word cannot mint account credentials cross-origin even with an ambient verified web cookie', async () => {
  const response = await POST(request('mint', {extensionId: null}, null), context('mint'));
  expect(response.status).toBe(403);
  expect(mocks.mint).not.toHaveBeenCalled();
});

test('rejected codes and exhausted credits remain errors rather than successful replacement text', async () => {
  mocks.exchange.mockRejectedValue(new ApiError(401, 'Connection code expired or already used'));
  expect((await POST(request('exchange', {code, extensionId: null}, null), context('exchange'))).status).toBe(401);
  mocks.rewrite.mockRejectedValue(new ApiError(429, 'Credit limit reached'));
  const response = await POST(request('rewrite', input), context('rewrite'));
  expect(response.status).toBe(429);
  expect(await response.json()).toEqual({error: 'Credit limit reached'});
});

test('Word can read its connected identity, revoke its token and preflight without cookie credentials', async () => {
  const user = await GET(request('user'), context('user'));
  expect(await user.json()).toEqual({_id: 'word-user', name: 'Student', email: 'student@example.test'});
  mocks.revoke.mockResolvedValue({revoked: true});
  expect((await POST(request('revoke', {}), context('revoke'))).status).toBe(200);
  expect(mocks.revoke).toHaveBeenCalledExactlyOnceWith(token);
  const preflight = OPTIONS();
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-headers')).toContain('Authorization');
  expect(preflight.headers.get('access-control-allow-credentials')).toBeNull();
});
