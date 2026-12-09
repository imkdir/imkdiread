export type AssociationResolution<T> = { kind: "resolved"; association: T } | { kind: "missing" | "ambiguous" | "absent" };
export function resolveAssociation<T>(candidates: readonly T[], requestedId: string | null | undefined, identify: (candidate: T) => string): AssociationResolution<T>;
export function libraryAssociationPrefix(membershipId: string): string;
export function libraryAssociationKey(membershipId: string, associationId: string): string;

export type FileAssociationIdentity = { kind: "hosted"; workId: string; associationId: string } | { kind: "library"; membershipId: string; associationId: string };
export function associationIdentityKey(identity: FileAssociationIdentity): string;
