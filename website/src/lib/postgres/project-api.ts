import type {Contracts} from './project-contracts';
import {operation} from './operations';
export {useOperationQuery as useQuery,useOperationMutation as useMutation} from './operations';
import {useInfiniteQuery,useMutation as mutation,useQueryClient} from '@tanstack/react-query';
import {useCallback} from 'react';
import {request} from './client';
import {usePostgresSession} from './session';
type Api=Contracts;
type Args<T>=T extends {args:infer A}?A:never;
type Result<T>=T extends {result:infer R}?R:never;
function op<M extends keyof Api,K extends keyof Api[M] & string>(module:M,name:K){return operation<Args<Api[M][K]>,Result<Api[M][K]>>('project-ops',`${String(module)}.${name}`);}
const ai=<K extends keyof Api['ai']['projectActions'] & string>(name:K)=>operation<Args<Api['ai']['projectActions'][K]>,Result<Api['ai']['projectActions'][K]>>('project-ops',`ai.projectActions.${name}`);
export type FunctionReturnType<T>=T extends {_result?:infer R}?R:never;
export const api={academicProjects:{get:op('academicProjects','get'),listForWorkspace:op('academicProjects','listForWorkspace'),create:op('academicProjects','create'),update:op('academicProjects','update'),remove:op('academicProjects','remove'),archive:op('academicProjects','archive'),duplicate:op('academicProjects','duplicate'),progress:op('academicProjects','progress'),listDocuments:op('academicProjects','listDocuments'),saveProposalDraft:op('academicProjects','saveProposalDraft'),confirmDefencePlan:op('academicProjects','confirmDefencePlan'),recordDefenceData:op('academicProjects','recordDefenceData'),prepareDefenceBook:op('academicProjects','prepareDefenceBook')},outlines:{list:op('outlines','list'),create:op('outlines','create'),update:op('outlines','update'),remove:op('outlines','remove'),reorder:op('outlines','reorder'),approveChapter:op('outlines','approveChapter')},evidence:{listForProject:op('evidence','listForProject'),remove:op('evidence','remove')},projectReviews:{listForProject:op('projectReviews','listForProject'),remove:op('projectReviews','remove')},users:{currentUser:op('users','currentUser')},workspaces:{listMine:op('workspaces','listMine')},documents:{create:op('documents','create')},researchSources:{listForWorkspace:op('researchSources','listForWorkspace'),listPageForWorkspace:op('researchSources','listPageForWorkspace'),get:op('researchSources','get')},ai:{projectActions:{buildProposal:ai('buildProposal'),generateOutline:ai('generateOutline'),draftSection:ai('draftSection'),extractEvidence:ai('extractEvidence'),generateReview:ai('generateReview')}}};
export function usePaginatedQuery<A,R>(operation:import('./operations').Operation<A,{page:R[];isDone:boolean;continueCursor:string}>,args:Omit<A,'paginationOpts'>|'skip',options:{initialNumItems:number}) {
 const session=usePostgresSession();const result=useInfiniteQuery({queryKey:['operations',session.data?.user.id,operation.name,args],initialPageParam:null as string|null,queryFn:({pageParam})=>request<{page:R[];isDone:boolean;continueCursor:string}>('project-ops',{operation:operation.name,args:{...(args==='skip'?{}:args),paginationOpts:{cursor:pageParam,numItems:options.initialNumItems}}}),enabled:args!=='skip'&&!!session.data?.user.emailVerified,getNextPageParam:page=>page.isDone?undefined:page.continueCursor});if(result.error)throw result.error;return {results:result.data?.pages.flatMap(page=>page.page)??[],status:result.isPending?'LoadingFirstPage':result.isFetchingNextPage?'LoadingMore':result.hasNextPage?'CanLoadMore':'Exhausted',loadMore:(_count:number)=>{void _count;void result.fetchNextPage();}};
}


export function useAction<A,R>(op:import('./operations').Operation<A,R>):(args:A)=>Promise<R>{
 const cache=useQueryClient();const {mutateAsync}=mutation({mutationFn:(args:A&{requestId:string})=>request<R>(op.endpoint,{operation:op.name,args}),retry:(count,error)=>error instanceof TypeError&&count<1,onSuccess:()=>{void cache.invalidateQueries();}});
 return useCallback((args:A)=>mutateAsync({...args,requestId:crypto.randomUUID()}),[mutateAsync]);
}
