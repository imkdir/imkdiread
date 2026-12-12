import { isCurrentAccountScope, type AccountScope } from "./accountScope";

// The key names the server's concurrency domain, not a route, button, revision
// or receipt. Revision witnesses and replay tokens remain with the domain.
export type MutationResource = Readonly<{
  domain: "work-bibliography" | "work-artwork" | "hosted-files" | "logical-membership" | "library-membership" | "author-directory" | "author-record" | "shared-query" | "quote-record" | "conversation-record" | "conversation-draft" | "quote-import" | "quote-creation" | "vocabulary-work" | "vocabulary-directory" | "work-activity" | "reading-progress" | "pdf-highlight";
  id: string;
}>;

export const workBibliography = (id: string): MutationResource => ({ domain: "work-bibliography", id });
export const workArtwork = (id: string): MutationResource => ({ domain: "work-artwork", id });
export const hostedFiles = (id: string): MutationResource => ({ domain: "hosted-files", id });

// The logical route and the private container route address the same membership.
// Keep both aliases during discovery promotion, including the original container.
export function membershipResources(membershipId?: string, logicalId?: string): MutationResource[] {
  const resources: MutationResource[] = [];
  if (membershipId) resources.push({ domain: "library-membership", id: membershipId });
  if (logicalId) resources.push({ domain: "logical-membership", id: logicalId });
  return resources;
}

export const authorDirectory = (): MutationResource => ({ domain: "author-directory", id: "all" });
export const authorRecord = (id: number): MutationResource => ({ domain: "author-record", id: String(id) });
export const sharedQueryResource = (key: string): MutationResource => ({ domain: "shared-query", id: key });
export const quoteRecord = (id: number): MutationResource => ({ domain: "quote-record", id: String(id) });
export const conversationRecord = (id: number): MutationResource => ({ domain: "conversation-record", id: String(id) });
export const conversationDraft = (workId: string): MutationResource => ({ domain: "conversation-draft", id: workId });
export const workActivity = (workId: string): MutationResource => ({ domain: "work-activity", id: workId });
export const readingProgress = (workId: string): MutationResource => ({ domain: "reading-progress", id: workId });

type Attempt = { resources: readonly MutationResource[]; receipt?: string; executing?: boolean; resolved?: boolean };
const sessions = new WeakMap<AccountScope, Set<Attempt>>();

function conflicts(a: MutationResource, b: MutationResource): boolean {
  if (a.domain === b.domain && a.id === b.id) return true;
  // Resolution can discover any record by name or provider identity. Until
  // that identity is known, it conflicts with every explicit Author writer.
  return (a.domain === "author-directory" && b.domain === "author-record") ||
    (b.domain === "author-directory" && a.domain === "author-record") ||
    (a.domain === "vocabulary-directory" && b.domain === "vocabulary-work") ||
    (b.domain === "vocabulary-directory" && a.domain === "vocabulary-work");
}

export type MutationLease = Readonly<{
  replace: (resources: readonly MutationResource[]) => boolean;
  release: () => void;
  retainRecovery: (receipt: string, resources: readonly MutationResource[]) => boolean;
}>;

// Replace an attempt's resource set atomically. Failure retains the original
// set; a successful identity transition never opens an unowned interval.
export function admitMutation(scope: AccountScope, resources: readonly MutationResource[]): MutationLease | undefined {
  let active = sessions.get(scope);
  if (!active) { active = new Set(); sessions.set(scope, active); }
  const leases = active;
  const attempt: Attempt = { resources: [] };
  let released = false;
  const replace = (next: readonly MutationResource[]) => {
    if (released || !isCurrentAccountScope(scope) || !next.length || next.some(resource => !resource.id)) return false;
    if ([...leases].some(other => other !== attempt && other.resources.some(a => next.some(b => conflicts(a, b))))) return false;
    attempt.resources = next.map(resource => ({ ...resource }));
    leases.add(attempt);
    return true;
  };
  if (!replace(resources)) return undefined;
  return { replace, release: () => { if (!released) { released = true; leases.delete(attempt); } },
    retainRecovery: (receipt, next) => {
      if (released || !receipt || [...leases].some(other => other.receipt === receipt) || !replace(next)) return false;
      attempt.receipt = receipt;
      attempt.executing = false;
      released = true; // transfer, not release
      return true;
    } };
}

export function acquireMutationResources(scope: AccountScope, resources: readonly MutationResource[]): (() => void) | undefined {
  // Some existing saves have no dirty resource stages; preserve their no-op admission.
  if (!resources.length) return isCurrentAccountScope(scope) ? () => {} : undefined;
  return admitMutation(scope, resources)?.release;
}

// A parked receipt is not an executing request. Only that same operation may
// reenter its resources; ordinary admission still sees the reservation.
function attempts(scope: AccountScope): Set<Attempt> {
  let values = sessions.get(scope);
  if (!values) { values = new Set(); sessions.set(scope, values); }
  return values;
}
function sameResources(a: readonly MutationResource[], b: readonly MutationResource[]) {
  return a.length === b.length && a.every(x => b.some(y => x.domain === y.domain && x.id === y.id));
}
export function restoreRecovery(scope: AccountScope, receipt: string, resources: readonly MutationResource[]): boolean {
  if (!isCurrentAccountScope(scope) || !receipt || !resources.length || resources.some(r => !r.id)) return false;
  const values = attempts(scope);
  const existing = [...values].find(a => a.receipt === receipt);
  if (existing) return sameResources(existing.resources, resources);
  // A persisted unresolved operation must still fence future admissions even
  // if another request was already admitted before the evidence was restored.
  values.add({ receipt, resources: resources.map(r => ({ ...r })), executing: false });
  return true;
}
export function admitRecoverableMutation(scope: AccountScope, receipt: string, resources: readonly MutationResource[]) {
  if (!isCurrentAccountScope(scope) || !receipt || !resources.length || resources.some(r => !r.id)) return undefined;
  const values = attempts(scope);
  let attempt = [...values].find(a => a.receipt === receipt);
  if (attempt && (attempt.executing || !sameResources(attempt.resources, resources))) return undefined;
  if ([...values].some(other => other !== attempt && other.resources.some(a => resources.some(b => conflicts(a, b))))) return undefined;
  if (!attempt) { attempt = { receipt, resources: resources.map(r => ({ ...r })) }; values.add(attempt); }
  const owned = attempt;
  owned.executing = true;
  let finished = false;
  return { finish(terminal: boolean) {
    if (finished) return;
    finished = true;
    owned.executing = false;
    if (terminal || owned.resolved || scope.signal.aborted) values.delete(owned);
  } };
}
// Matching terminal evidence (or an explicitly chosen abandonment) may retire
// a reservation, never another operation's execution. An active attempt still
// holds its resources until its execution actually returns.
export function resolveRecovery(scope: AccountScope, receipt: string) {
  if (!isCurrentAccountScope(scope)) return;
  const values = sessions.get(scope);
  const attempt = values && [...values].find(a => a.receipt === receipt);
  if (!attempt) return;
  if (attempt.executing) attempt.resolved = true;
  else values?.delete(attempt);
}

export function recoveryExecuting(scope: AccountScope, receipt: string) {
  return [...(sessions.get(scope) ?? [])].some(attempt => attempt.receipt === receipt && attempt.executing);
}
