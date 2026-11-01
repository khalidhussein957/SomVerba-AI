// @vitest-environment node
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
const state=vi.hoisted(()=>({env:undefined as undefined|Record<string,unknown>,local:vi.fn(),fetch:vi.fn()}));
vi.mock('@opennextjs/cloudflare',()=>({getCloudflareContext:()=>{if(!state.env)throw Error('No Worker context');return {env:state.env};}}));
vi.mock('./auth',()=>({postgresAuth:()=>({api:{getSession:state.local}})}));
import {serverSession} from './server-session';
beforeEach(()=>{vi.clearAllMocks();state.env=undefined;vi.unstubAllEnvs();vi.stubEnv('SOMVERBA_API_ORIGIN','');});
afterEach(()=>vi.unstubAllEnvs());
test('Node development uses the existing local session service',async()=>{
  const session={user:{id:'student',emailVerified:true}};
  state.local.mockResolvedValue(session);
  const headers=new Headers({cookie:'session=local'});
  expect(await serverSession(headers)).toEqual(session);
  expect(state.local).toHaveBeenCalledWith({headers});
});
test('Worker SSR forwards cookies and trusted client IP only to the configured API service',async()=>{
  const session={user:{id:'student',emailVerified:true}};
  state.env={API:{fetch:state.fetch},NEON_AUTH_URL:'https://somverba.example'};
  state.fetch.mockResolvedValue(Response.json(session));
  expect(await serverSession(new Headers({cookie:'session=private',host:'evil.example','x-forwarded-host':'evil.example','cf-connecting-ip':'192.0.2.1','x-forwarded-for':'198.51.100.99'}))).toEqual(session);
  const request=state.fetch.mock.calls[0][0] as Request;
  expect(request.url).toBe('https://somverba.example/api/postgres/auth/get-session');
  expect(request.headers.get('cookie')).toBe('session=private');
  expect(request.headers.has('host')).toBe(false);
  expect(request.headers.has('x-forwarded-host')).toBe(false);
  expect(request.headers.get('cf-connecting-ip')).toBe('192.0.2.1');
  expect(request.headers.has('x-forwarded-for')).toBe(false);
  expect(state.local).not.toHaveBeenCalled();
});
test('missing Worker bindings and failed authentication service fail closed',async()=>{
  state.env={};
  await expect(serverSession(new Headers())).rejects.toThrow('Configure API binding');
  state.env={API:{fetch:state.fetch},NEON_AUTH_URL:'https://somverba.example'};
  state.fetch.mockResolvedValue(new Response('Unavailable',{status:503}));
  await expect(serverSession(new Headers())).rejects.toThrow('Session service unavailable');
  expect(state.local).not.toHaveBeenCalled();
});
test('local split-service development uses the configured API origin',async()=>{
  vi.stubEnv('SOMVERBA_API_ORIGIN','http://localhost:8787');
  vi.stubEnv('NEON_AUTH_URL','http://localhost:3000');
  const fetch=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json(null));
  try{
    expect(await serverSession(new Headers({cookie:'session=local','cf-connecting-ip':'198.51.100.99','x-forwarded-for':'198.51.100.99'}))).toBeNull();
    const request=fetch.mock.calls[0][0] as Request;
    expect(request.url).toBe('http://localhost:8787/api/postgres/auth/get-session');
    expect(request.headers.get('cookie')).toBe('session=local');
    expect(request.headers.has('cf-connecting-ip')).toBe(false);
    expect(request.headers.has('x-forwarded-for')).toBe(false);
    expect(state.local).not.toHaveBeenCalled();
  }finally{fetch.mockRestore();}
});
