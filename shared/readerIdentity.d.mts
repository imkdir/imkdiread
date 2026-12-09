export const personalWorkPrefix: "personal-";
export function isPersonalWorkId(id?: string | null): boolean;
export function personalReaderId(membershipId: string): string;
export type ReaderIdentity = { kind: "membership"; membershipId: string } | { kind: "logical"; workId: string };
export function readerIdentity(id: string): ReaderIdentity;
