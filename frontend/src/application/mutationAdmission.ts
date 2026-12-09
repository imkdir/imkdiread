import { isCurrentAccountScope, type AccountScope } from "./accountScope";

// The key names the server's concurrency domain, not a route, button, revision
// or receipt. Revision witnesses and replay tokens remain with the domain.
export type MutationResource = Readonly<{
  domain: "work-bibliography" | "hosted-files" | "logical-membership" | "library-membership" | "author-directory" | "author-record" | "shared-query" | "quote-record" | "conversation-draft";
  id: string;
}>;

export const workBibliography = (id: string): MutationResource => ({ domain: "work-bibliography", id });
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
export const conversationDraft = (workId: string): MutationResource => ({ domain: "conversation-draft", id: workId });

type Attempt = { resources: readonly MutationResource[] };
const sessions = new WeakMap<AccountScope, Set<Attempt>>();

function conflicts(a: MutationResource, b: MutationResource): boolean {
  if (a.domain === b.domain && a.id === b.id) return true;
  // Resolution can discover any record by name or provider identity. Until
  // that identity is known, it conflicts with every explicit Author writer.
  return (a.domain === "author-directory" && b.domain === "author-record") ||
    (b.domain === "author-directory" && a.domain === "author-record");
}

export type MutationLease = Readonly<{
  replace: (resources: readonly MutationResource[]) => boolean;
  release: () => void;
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
  return { replace, release: () => { released = true; leases.delete(attempt); } };
}

export function acquireMutationResources(scope: AccountScope, resources: readonly MutationResource[]): (() => void) | undefined {
  // Some existing saves have no dirty resource stages; preserve their no-op admission.
  if (!resources.length) return isCurrentAccountScope(scope) ? () => {} : undefined;
  return admitMutation(scope, resources)?.release;
}
