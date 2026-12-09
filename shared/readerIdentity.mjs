// Reader route IDs are a transport namespace, not logical Work IDs.
export const personalWorkPrefix = "personal-";
export const isPersonalWorkId = id => typeof id === "string" && /^personal-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
export const personalReaderId = membershipId => personalWorkPrefix + membershipId;
export function readerIdentity(id) {
  return isPersonalWorkId(id)
    ? { kind: "membership", membershipId: id.slice(personalWorkPrefix.length) }
    : { kind: "logical", workId: id };
}

// Compare already resolved reader scopes, not raw authorization claims. The
// caller must still establish ownership/access before using this equivalence.
export function readerScopeMatches(left, right) {
  return left.id === right.id || (left.logicalId ?? left.id) === (right.logicalId ?? right.id);
}
