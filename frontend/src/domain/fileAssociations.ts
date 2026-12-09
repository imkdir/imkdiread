import type { LibraryMembershipIdentity, LibraryAssociationFields } from "./catalogue";
import { resolveAssociation } from "../../../shared/fileAssociation.mjs";

type Membership<F extends LibraryAssociationFields> = LibraryMembershipIdentity & { files: F[] };
export type FileAssociation<W, F> = { source: W; file: F };

// A locator identifies a resource in a source, not an association. Preserve
// the existing locator representation for inventory and legacy reading keys.
export const itemKey = (sourceId: string, path: string) => sourceId + "/" + path;

type AssociationIndex<W, F> = {
  byFileId: ReadonlyMap<string, readonly FileAssociation<W, F>[]>;
  logicalByFileId: ReadonlyMap<string, readonly FileAssociation<W, F>[]>;
  logicalByLocator: ReadonlyMap<string, readonly FileAssociation<W, F>[]>;
};

// Each immutable catalogue snapshot has one account-local association index.
// The WeakMap does not retain obsolete snapshots or their records.
export function createAssociationIndex<F extends LibraryAssociationFields, W extends Membership<F>>() {
  const cache = new WeakMap<readonly W[], AssociationIndex<W, F>>();
  return (works: readonly W[]): AssociationIndex<W, F> => {
    const cached = cache.get(works);
    if (cached) return cached;
    const byFileId = new Map<string, FileAssociation<W, F>[]>();
    const logicalByFileId = new Map<string, FileAssociation<W, F>[]>();
    const logicalByLocator = new Map<string, FileAssociation<W, F>[]>();
    const add = (index: Map<string, FileAssociation<W, F>[]>, key: string, entry: FileAssociation<W, F>) => {
      const existing = index.get(key);
      if (existing) existing.push(entry);
      else index.set(key, [entry]);
    };
    for (const source of works) for (const file of source.files) {
      const entry = { source, file };
      add(byFileId, file.fileId, entry);
      if (source.catalogueWorkId) {
        add(logicalByFileId, file.fileId, entry);
        add(logicalByLocator, itemKey(file.sourceId, file.path), entry);
      }
    }
    const result = { byFileId, logicalByFileId, logicalByLocator };
    cache.set(works, result);
    return result;
  };
}

// Work selection groups multiple ranges of the same logical Work without
// discarding the distinct associations required by the reader.
export function associatedMemberships<W extends LibraryMembershipIdentity, F>(entries: readonly FileAssociation<W, F>[]): W[] {
  const byWork = new Map<string, W>();
  for (const { source } of entries) if (source.catalogueWorkId) byWork.set(source.catalogueWorkId, source);
  return [...byWork.values()];
}

export function associatedEditorMembership<W extends LibraryMembershipIdentity>(memberships: readonly W[], currentMembershipId?: string): W | undefined {
  const current = memberships.find(source => source.id === currentMembershipId);
  if (current) return current;
  const resolved = resolveAssociation(memberships, undefined, source => source.id);
  return resolved.kind === "resolved" ? resolved.association : undefined;
}
