import {expect,test} from 'vitest';
import {clientHeaders} from './client-identity';
test('local client identities isolate rate-limit subnets while retaining unrelated headers',()=>{
 const first=clientHeaders({origin:'http://localhost:3200','x-custom':'retained'});
 const second=clientHeaders();
 expect(first.origin).toBe('http://localhost:3200');
 expect(first['x-custom']).toBe('retained');
 expect(first['cf-connecting-ip']).toBe(first['x-forwarded-for']);
 expect(first['cf-connecting-ip']).toMatch(/^2001:db8:[0-9a-f]{4}:[0-9a-f]{4}::1$/);
 expect(first['cf-connecting-ip']).not.toBe(second['cf-connecting-ip']);
});
