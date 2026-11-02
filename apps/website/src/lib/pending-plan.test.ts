// @vitest-environment jsdom
import {beforeEach,expect,test,vi} from 'vitest';
import {authAlternateUrl,authDestination,peekPendingPlan,readPendingPlanFromQuery,stashPendingPlan,takePendingPlan} from './pending-plan';
beforeEach(()=>{sessionStorage.clear();vi.restoreAllMocks();});
test.each(['month','year'] as const)('plan survives sign-up/sign-in and email verification redirect (%s)',interval=>{
 const params=new URLSearchParams({plan:'academic',interval});
 const alternate=new URL(authAlternateUrl('/auth/sign-in',params),'https://app.example');
 expect(alternate.searchParams.get('plan')).toBe('academic');expect(alternate.searchParams.get('interval')).toBe(interval);
 const destination=authDestination(alternate.searchParams);
 expect(destination).toBe(`/dashboard/subscription?checkout=academic&interval=${interval}`);
 const verify=new URLSearchParams({email:'student@example.org',redirect:destination});
 expect(authDestination(verify)).toBe(destination);
 stashPendingPlan(readPendingPlanFromQuery(params)!);
 expect(authDestination(new URLSearchParams(),peekPendingPlan())).toBe(destination);
 expect(takePendingPlan()).toEqual({planKey:'academic',interval});expect(peekPendingPlan()).toBeNull();
});
test('unsafe redirects and malformed stored selections cannot replace local review routes',()=>{
 for(const redirect of ['https://evil.example','//evil.example','/\\evil.example','/\n/evil.example'])expect(authDestination(new URLSearchParams({redirect,plan:'pro',interval:'year'}))).toBe('/dashboard/subscription?checkout=pro&interval=year');
 for(const plan of ['free','team','pro&interval=year','x'.repeat(81)])expect(readPendingPlanFromQuery(new URLSearchParams({plan}))).toBeNull();
 sessionStorage.setItem('somverba:pending-plan:v1',JSON.stringify({planKey:'pro',interval:'invalid'}));expect(peekPendingPlan()).toBeNull();
 vi.spyOn(Storage.prototype,'getItem').mockImplementation(()=>{throw new Error('Blocked storage')});expect(peekPendingPlan()).toBeNull();
});

test('explicit Free replaces stored and query redirect paid intent',()=>{
 stashPendingPlan({planKey:'pro',interval:'year'});
 const query=new URLSearchParams({plan:'free',redirect:'/dashboard/subscription?checkout=pro&interval=year'});
 expect(authDestination(query,peekPendingPlan())).toBe('/dashboard');
 expect(authAlternateUrl('/auth/sign-in',query)).toBe('/auth/sign-in?plan=free');
});
