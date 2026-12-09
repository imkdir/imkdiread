// Reader route IDs are a transport namespace, not logical Work IDs.
export const personalWorkPrefix = "personal-";
export const isPersonalWorkId = id => typeof id === "string" && /^personal-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
export const personalReaderId = membershipId => personalWorkPrefix + membershipId;
export function readerIdentity(id) {
  return isPersonalWorkId(id)
    ? { kind: "membership", membershipId: id.slice(personalWorkPrefix.length) }
    : { kind: "logical", workId: id };
}
