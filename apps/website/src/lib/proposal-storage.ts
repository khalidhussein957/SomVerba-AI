import { validateProposalDraft, type ProposalDraftValue } from "../../../../shared/proposal-draft";
/** Compare content independently of property order after a server round trip. */
export function proposalValueKey(value: unknown): string {
  const normalize = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(normalize);
    if (node && typeof node === "object") return Object.fromEntries(Object.keys(node).sort().map(key => [key, normalize((node as Record<string, unknown>)[key])]));
    return node;
  };
  return JSON.stringify(normalize(value));
}
export type DraftRecovery = { version: number; value: ProposalDraftValue };
export function proposalStorageKey(userId: string, projectId: string, session?: string) {
  const base = `proposal-draft:v1:${userId}:${projectId}`;
  return session ? `${base}:session:${session}` : base;
}
export function listProposalRecoveries(storage: Storage, base: string, exclude?: string) {
  const copies: { key: string; recovery: DraftRecovery }[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || key === exclude || (key !== base && !key.startsWith(`${base}:session:`))) continue;
    const recovery = readProposalRecovery(storage.getItem(key));
    if (recovery) copies.push({ key, recovery });
  }
  return copies;
}
/** Read first; allocate a private write destination without duplicating recovery
 * data on every refresh. The pointer advances only after a successful write. */
export function openProposalRecovery(storage: Storage, tabStorage: Storage, base: string, session: string) {
  const key = `${base}:session:${session}`;
  let local: DraftRecovery | null = null;
  let warning: string | undefined;
  try {
    const previousKey = tabStorage.getItem(base) ?? base;
    const allowed = previousKey === base || previousKey.startsWith(`${base}:session:`);
    local = allowed ? readProposalRecovery(storage.getItem(previousKey)) : null;
    if (!local) tabStorage.setItem(base, key);
  } catch { warning = "Browser recovery is unavailable. Keep this page open until your draft is saved to the project."; }
  return { key, local, warning };
}
export function writeProposalRecovery(storage: Storage, tabStorage: Storage, base: string, key: string, recovery: DraftRecovery) {
  // Avoid duplicating unchanged recovery on a fresh mount; never delete or
  // overwrite the source entry, which may still belong to another active tab.
  const previousKey = tabStorage.getItem(base) ?? base;
  if (previousKey && (previousKey === base || previousKey.startsWith(`${base}:session:`))) {
    const previous = readProposalRecovery(storage.getItem(previousKey));
    if (previous?.version === recovery.version && proposalValueKey(previous.value) === proposalValueKey(recovery.value)) return;
  }
  storage.setItem(key, JSON.stringify(recovery));
  tabStorage.setItem(base, key);
}
export function readProposalRecovery(raw: string | null): DraftRecovery | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as DraftRecovery;
    if (!Number.isSafeInteger(parsed.version) || parsed.version < 0) return null;
    validateProposalDraft(parsed.value);
    return parsed;
  } catch { return null; }
}
export function resumeProposal(server: DraftRecovery | undefined, local: DraftRecovery | null, fallback: ProposalDraftValue) {
  const identical = !!local && !!server && proposalValueKey(local.value) === proposalValueKey(server.value);
  return { value: identical ? server!.value : local?.value ?? server?.value ?? fallback,
    version: identical ? server!.version : local?.version ?? server?.version ?? 0,
    conflict: !identical && !!local && local.version !== (server?.version ?? 0),
    dirty: !identical && !!local && proposalValueKey(local.value) !== proposalValueKey(server?.value ?? fallback) };
}
