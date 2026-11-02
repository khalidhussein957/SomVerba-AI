// @vitest-environment node
import {beforeEach,expect,test,vi} from 'vitest';
import type {Pool} from 'pg';
vi.mock('./workspaces',()=>({workspaceAccess:vi.fn()}));
import {workspaceAccess} from './workspaces';
import {onboardingStatus} from './onboarding';
const query=vi.fn();const db={query} as unknown as Pool;
beforeEach(()=>vi.resetAllMocks());
test('does not expose progress to a non-member',async()=>{
 vi.mocked(workspaceAccess).mockRejectedValueOnce(new Error('Not found'));
 await expect(onboardingStatus(db,'outsider','private-workspace')).rejects.toThrow('Not found');
 expect(query).not.toHaveBeenCalled();
});
test('returns saved milestones scoped to the authenticated user and workspace',async()=>{
 const progress={document:true,source:false,chat:true,review:false};query.mockResolvedValueOnce({rows:[progress]});
 await expect(onboardingStatus(db,'writer','workspace')).resolves.toEqual(progress);
 expect(workspaceAccess).toHaveBeenCalledWith(db,'writer','workspace');
 const [sql,args]=query.mock.calls[0];expect(args).toEqual(['workspace','writer']);
 expect(sql).toContain("status='completed'");expect(sql).toContain("m.role='assistant'");
 expect(sql).toContain('created_by=$2');
});
