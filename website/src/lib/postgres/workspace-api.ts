import type {Contracts} from './workspace-contracts';
import {operation} from './operations';
type Api=Contracts;
type Args<T>=T extends {args:infer A}?A:never;
type Result<T>=T extends {result:infer R}?R:never;
function op<M extends keyof Api,K extends keyof Api[M] & string>(module:M,name:K){return operation<Args<Api[M][K]>,Result<Api[M][K]>>('workspace-ops',`${String(module)}.${name}`);}
export const api={
  organizations:{listMine:op('organizations','listMine'),createOrganization:op('organizations','createOrganization'),listMembers:op('organizations','listMembers'),listWorkspaces:op('organizations','listWorkspaces'),updateOrganization:op('organizations','updateOrganization'),inviteMember:op('organizations','inviteMember'),setMemberRole:op('organizations','setMemberRole'),removeMember:op('organizations','removeMember'),attachWorkspace:op('organizations','attachWorkspace'),detachWorkspace:op('organizations','detachWorkspace'),deleteOrganization:op('organizations','deleteOrganization'),listMyInvitations:op('organizations','listMyInvitations'),listInvitations:op('organizations','listInvitations'),revokeInvitation:op('organizations','revokeInvitation'),acceptInvitation:op('organizations','acceptInvitation'),declineInvitation:op('organizations','declineInvitation')},
  assignments:{createAssignment:op('assignments','createAssignment'),listForOrganization:op('assignments','listForOrganization'),listMine:op('assignments','listMine'),listStudentsForAssignment:op('assignments','listStudentsForAssignment'),addStudent:op('assignments','addStudent'),removeStudent:op('assignments','removeStudent'),updateStatus:op('assignments','updateStatus'),deleteAssignment:op('assignments','deleteAssignment')},
  workspaces:{listMine:op('workspaces','listMine'),listMembers:op('workspaces','listMembers'),ensureMinePersonal:op('workspaces','ensureMinePersonal'),createWorkspace:op('workspaces','createWorkspace'),inviteByEmail:op('workspaces','inviteByEmail'),setMemberRole:op('workspaces','setMemberRole'),removeMember:op('workspaces','removeMember'),deleteWorkspace:op('workspaces','deleteWorkspace'),updateSystemPrompt:op('workspaces','updateSystemPrompt')},
  workspaceInvitations:{listMine:op('workspaceInvitations','listMine'),listForWorkspace:op('workspaceInvitations','listForWorkspace'),revoke:op('workspaceInvitations','revoke'),accept:op('workspaceInvitations','accept'),decline:op('workspaceInvitations','decline')},
  teamAnalytics:{forWorkspace:op('teamAnalytics','forWorkspace')},institutionalAnalytics:{forOrganization:op('institutionalAnalytics','forOrganization')},
  workspaceBilling:{forWorkspace:op('workspaceBilling','forWorkspace')},
  documents:{list:op('documents','list'),create:op('documents','create')},
};
