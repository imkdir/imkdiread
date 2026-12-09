import { isCurrentAccountScope, type AccountScope } from "./accountScope";

// The key names the server's concurrency domain, not a route, button, revision
// or receipt. Revision witnesses and replay tokens remain with the domain.
export type MutationResource = Readonly<{
  domain: "work-bibliography" | "hosted-files" | "logical-membership" | "library-membership";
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

const sessions = new WeakMap<AccountScope, Map<string, symbol>>();

// All-or-nothing admission: no queued operations, no partially held resource
// sets, and no acquisition order deadlocks. The token identifies this attempt
// only; it must never be used as a server idempotency key.
export function acquireMutationResources(scope: AccountScope, resources: readonly MutationResource[]): (() => void) | undefined {
  if (!isCurrentAccountScope(scope) || resources.some(resource => !resource.id)) return undefined;
  const keys = [...new Set(resources.map(({ domain, id }) => JSON.stringify([domain, id])))];
  let active = sessions.get(scope);
  if (!active) {
    active = new Map();
    sessions.set(scope, active);
  }
  const leases = active;
  if (keys.some(key => leases.has(key))) return undefined;
  const attempt = Symbol("mutation attempt");
  for (const key of keys) leases.set(key, attempt);
  return () => {
    for (const key of keys) if (leases.get(key) === attempt) leases.delete(key);
  };
}
