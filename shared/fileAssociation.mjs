// Candidates must already be scoped to the authorized Work or membership.
// An explicitly requested association never falls back to a different one.
export function resolveAssociation(candidates, requestedId, identify) {
  if (requestedId != null) {
    const association = candidates.find(candidate => identify(candidate) === requestedId);
    return association === undefined ? { kind: "missing" } : { kind: "resolved", association };
  }
  if (candidates.length === 1) return { kind: "resolved", association: candidates[0] };
  return { kind: candidates.length ? "ambiguous" : "absent" };
}

// The account is supplied by the storage namespace. Preserve the existing
// persisted key format: a membership and association, never a PDF locator.
export const libraryAssociationPrefix = membershipId => `@${membershipId}/`;
export const libraryAssociationKey = (membershipId, associationId) => libraryAssociationPrefix(membershipId) + associationId;

// Presentation identity for mixed hosted/private lists. The account is implicit
// in the owning reader scope; this key is never sent over the wire or persisted.
export function associationIdentityKey(identity) {
  return JSON.stringify([identity.kind, identity.kind === "hosted" ? identity.workId : identity.membershipId, identity.associationId]);
}
